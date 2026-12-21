import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { proposeWithEgress } from "../src/commands.ts";
import type { LineProposalInput } from "../src/contract.ts";
import { createEgressBoundary } from "../src/egress/boundary.ts";
import { createFolderTransport } from "../src/egress/folder-transport.ts";
import { nodeEgressFs, type EgressFs } from "../src/egress/fs.ts";
import { parseEgressConfig, type EgressConfig } from "../src/egress/config.ts";
import { respondOnce } from "../src/egress/simulated-responder.ts";
import { createProposalPipeline } from "../src/pipelines/proposal.ts";
import type { LlmClient, PipelineDeps } from "../src/types.ts";

// Hallazgos M1, M2, B1, B3 y A1(8, 9) de la revisión de seguridad. Solo datos inventados.

const SCOPE_A = "aaaaaaaaaaaaaaaa1111";
const SCOPE_B = "bbbbbbbbbbbbbbbb2222";
const options: LineProposalInput["options"] = [
  { id: "c-office", kind: "category", label: "Office expenses" },
  { id: "c-ads", kind: "category", label: "Advertising and marketing" },
  { id: "c-other", kind: "category", label: "Other expenses" },
];
const input = (over: Partial<LineProposalInput> = {}): LineProposalInput => ({
  line: { date: "2026-03-12", description: "CARD PAYMENT FLYERS MARKETING PRINT", amountPence: -1200 },
  ownerText: "",
  options,
  locale: "es",
  privacy: "hybrid",
  scope: SCOPE_A,
  ...over,
});

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lh-egress-h-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
function config(over: Record<string, unknown> = {}): EgressConfig {
  return parseEgressConfig({
    mode: "hybrid",
    approval: "auto",
    exchangeDir: join(root, "Intercambio"),
    stateDir: join(root, "Salida"),
    privateNames: ["Quentin Ashgrove"],
    ...over,
  });
}
function model(optionId = "c-other") {
  const completeJson = vi.fn(async () => ({ optionId, reason: "Dudoso.", ruleText: "" }));
  const deps: PipelineDeps = {
    llm: { supportsImages: false, completeJson } as unknown as LlmClient,
    ctx: { signal: new AbortController().signal, progress: vi.fn(), betweenSteps: vi.fn(async () => {}) },
  };
  return { deps, completeJson };
}
const files = async (dir: string) => readdir(dir).catch(() => [] as string[]);
const UUID = "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f";

// ------------------------------------------------------------------ M1

it("M1: a hostile inbox (folders, links, foreign files) never blocks collect nor loses shared files", async () => {
  const cfg = config();
  const egress = createEgressBoundary(cfg);
  const propose = createProposalPipeline({ egress: egress.forRequest(input()) });
  expect(await propose(input(), model().deps)).toMatchObject({ externalPending: true });
  const inbox = join(cfg.exchangeDir, "inbox");
  await mkdir(join(inbox, UUID + ".json"));
  await writeFile(join(inbox, "desktop.ini"), "[.ShellClassInfo]");
  await writeFile(join(inbox, "notes.txt"), "not an answer");
  await writeFile(join(root, "elsewhere.json"), "{}");
  // A link may need privileges on Windows: when it cannot be made, the rest still counts.
  await symlink(join(root, "elsewhere.json"), join(inbox, "1e1e1e1e-1e1e-4e1e-8e1e-1e1e1e1e1e1e.json")).catch(() => {});
  for (let i = 0; i < 3; i++)
    expect(await egress.collect()).toEqual({ accepted: 0, rejected: [], expired: 0 });
  // Nothing foreign was moved or deleted from the shared folder.
  expect((await files(inbox)).filter((n) => !n.startsWith("1e1e")).sort()).toEqual(
    [UUID + ".json", "desktop.ini", "notes.txt"].sort(),
  );
  expect(await files(join(cfg.stateDir, "rejected"))).toEqual([]);
  // A real answer still gets through.
  expect(await respondOnce(cfg.exchangeDir)).toBe(1);
  expect(await egress.collect()).toMatchObject({ accepted: 1 });
});

it("M1: rejected/ is capped, oldest first", async () => {
  let now = new Date("2026-03-12T10:00:00Z");
  const cfg = config();
  const egress = createEgressBoundary(cfg, { now: () => now });
  const inbox = join(cfg.exchangeDir, "inbox");
  await mkdir(inbox, { recursive: true });
  for (let i = 0; i < 205; i++) {
    const id = `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;
    await writeFile(join(inbox, id + ".json"), "not json");
    now = new Date(now.getTime() + 1000);
    await egress.collect();
  }
  const kept = await files(join(cfg.stateDir, "rejected"));
  expect(kept).toHaveLength(200);
  expect(kept.some((name) => name.includes("00000000-0000"))).toBe(false);
  expect(kept.some((name) => name.includes("00000204-0000"))).toBe(true);
  // 205 recogidas sobre disco real: en Windows con antivirus puede pasar de los 5 s por defecto.
}, 20_000);

// ------------------------------------------------------------------ M2

it("M2: without a scope nothing leaves, and the cache of one business never answers another", async () => {
  const cfg = config();
  const egress = createEgressBoundary(cfg);
  // No scope (an older app): local only.
  const unscoped = input({ scope: undefined });
  expect(egress.forRequest(unscoped).allows("hybrid")).toBe(false);
  expect(egress.allows("hybrid")).toBe(false);
  expect(await createProposalPipeline({ egress: egress.forRequest(unscoped) })(unscoped, model().deps)).toMatchObject({
    externalPending: false,
  });
  expect(await files(join(cfg.exchangeDir, "outbox"))).toEqual([]);

  // Business A asks and gets an external answer.
  const a = input();
  await createProposalPipeline({ egress: egress.forRequest(a) })(a, model().deps);
  expect(await respondOnce(cfg.exchangeDir)).toBe(1);
  expect(await egress.forRequest(a).lookup("hybrid", { description: a.line.description, amountPence: -1200 }, options)).toMatchObject({
    status: "answered",
  });
  // Business B with the very same line: a miss, not A's answer.
  expect(
    await egress.forRequest(input({ scope: SCOPE_B })).lookup("hybrid", { description: a.line.description, amountPence: -1200 }, options),
  ).toEqual({ status: "miss" });
});

it("M2: an external answer never replaces the local model; disagreeing, the local one stands", async () => {
  const cfg = config();
  const egress = createEgressBoundary(cfg);
  const propose = proposeWithEgress(egress);
  await propose(input(), model("c-other").deps);
  await respondOnce(cfg.exchangeDir); // answers "Advertising and marketing"
  const disagree = model("c-other");
  const answer = await propose(input(), disagree.deps);
  expect(disagree.completeJson).toHaveBeenCalled();
  expect(answer).toMatchObject({ optionId: "c-other", source: "local", externalPending: false });
  expect(answer.reason).toBe(
    "Dudoso. La consulta externa enmascarada proponía «Advertising and marketing»; se mantiene la propuesta local.",
  );
  const agree = model("c-ads");
  expect(await propose(input(), agree.deps)).toMatchObject({ optionId: "c-ads", source: "external" });
  expect(agree.completeJson).toHaveBeenCalled();
});

it("M2: the external cache lasts 14 days by default (at most 90)", () => {
  expect(config().cacheTtlMs).toBe(14 * 86400000);
  expect(() => config({ cacheTtlDays: 91 })).toThrow();
});

// ------------------------------------------------------------------ A1 (8, 9)

it("A1: the app's private names are masked and checked again before delivery", async () => {
  const cfg = config();
  const egress = createEgressBoundary(cfg);
  const row = input({
    line: { date: "2026-03-12", description: "CARD PAYMENT MARKETING ROSAMUND FELLOWES PRINT", amountPence: -1200 },
    privateNames: ["Rosamund Fellowes"],
  });
  await createProposalPipeline({ egress: egress.forRequest(row) })(row, model().deps);
  const [name] = await files(join(cfg.exchangeDir, "outbox"));
  const body = await readFile(join(cfg.exchangeDir, "outbox", name), "utf8");
  expect(body).not.toMatch(/rosamund|fellowes/i);
  expect(JSON.parse(body).rows[0].text).toBe("CARD PAYMENT MARKETING [PROVEEDOR] PRINT");
});

it("A1: approval auto is refused without local private names", () => {
  expect(() => config({ privateNames: [] })).toThrow(/privateNames/);
  expect(() => config({ privateNames: [], approval: "each" })).not.toThrow();
});

// ------------------------------------------------------------------ B1

it("B1: a short private name does not block every packet, and a blocked packet leaves no record", async () => {
  // «Ed» appears in the schema text ("listed", "need"…) but not as a word of the row.
  const cfg = config({ privateNames: ["Ed"] });
  const egress = createEgressBoundary(cfg);
  const row = input();
  expect(await createProposalPipeline({ egress: egress.forRequest(row) })(row, model().deps)).toMatchObject({
    externalPending: true,
  });
  expect(await files(join(cfg.exchangeDir, "outbox"))).toHaveLength(1);

  // If a packet ever carries a private name as a word of a row (here: a pending packet edited
  // in the private folder), the last check refuses it and nothing is left behind.
  const cfg2 = config({
    approval: "each",
    stateDir: join(root, "Salida2"),
    exchangeDir: join(root, "Intercambio2"),
  });
  const egress2 = createEgressBoundary(cfg2);
  const named = input({ privateNames: ["Wendeline Strand"] });
  await createProposalPipeline({ egress: egress2.forRequest(named) })(named, model().deps);
  const [packet] = await egress2.listPending();
  const path = join(cfg2.stateDir, "pending", packet.id + ".json");
  const body = JSON.parse(await readFile(path, "utf8"));
  body.rows[0].text = "CARD PAYMENT WENDELINE STRAND";
  await writeFile(path, JSON.stringify(body, null, 2));
  await expect(egress2.approve(packet.id)).rejects.toThrow(/Private name/);
  expect(await files(join(cfg2.exchangeDir, "outbox"))).toEqual([]);
  expect(await files(join(cfg2.stateDir, "pending"))).toEqual([]);
  expect(await files(join(cfg2.stateDir, "queries"))).toEqual([]);
  expect(await egress2.listEgress()).toEqual([]);
});

// ------------------------------------------------------------------ B3

it("B3: back in local mode, what was sent is withdrawn from outbox/ and logged", async () => {
  const hybrid = config();
  const before = createEgressBoundary(hybrid);
  const row = input();
  await createProposalPipeline({ egress: before.forRequest(row) })(row, model().deps);
  const outbox = join(hybrid.exchangeDir, "outbox");
  expect(await files(outbox)).toHaveLength(1);
  await writeFile(join(outbox, "desktop.ini"), "x");
  const local = createEgressBoundary({ ...hybrid, mode: "local" });
  expect(await local.retireIfLocal()).toBe(1);
  expect(await files(outbox)).toEqual(["desktop.ini"]);
  expect(await files(join(hybrid.stateDir, "queries"))).toEqual([]);
  const ledger = await local.listEgress();
  expect(ledger.map((entry) => ("reason" in entry ? entry.reason : "damaged"))).toEqual([
    "doubtful_local",
    "withdrawn_local",
  ]);
  // In hybrid it does nothing.
  expect(await createEgressBoundary(hybrid).retireIfLocal()).toBe(0);
});

// ------------------------------------------------------------------ escritura atómica en Windows

/** Sistema de archivos real cuyo renombrado falla `failures` veces con `code` (antivirus, indexador). */
function flakyRename(failures: number, code = "EPERM"): EgressFs {
  let left = failures;
  return {
    ...nodeEgressFs,
    async rename(from, to) {
      if (left-- > 0) throw Object.assign(new Error(code + ": rename"), { code });
      return nodeEgressFs.rename(from, to);
    },
  };
}

it("send: a briefly busy rename (EPERM/EBUSY/EACCES) is retried and leaves no temporary file", async () => {
  const exchange = join(root, "Intercambio");
  for (const code of ["EPERM", "EBUSY", "EACCES"]) {
    const id = UUID.replace("0f0f0f0f", code === "EPERM" ? "0a0a0a0a" : code === "EBUSY" ? "0b0b0b0b" : "0c0c0c0c");
    await createFolderTransport(exchange, flakyRename(2, code)).send(id, "{}");
  }
  expect((await files(join(exchange, "outbox"))).sort()).toEqual(
    ["0a0a0a0a", "0b0b0b0b", "0c0c0c0c"].map((p) => UUID.replace("0f0f0f0f", p) + ".json"),
  );
});

it("send and the test responder: a rename that keeps failing removes its temporary file", async () => {
  const exchange = join(root, "Intercambio");
  await expect(createFolderTransport(exchange, flakyRename(100)).send(UUID, "{}")).rejects.toThrow(/EPERM/);
  await expect(createFolderTransport(exchange, flakyRename(1, "ENOSPC")).send(UUID, "{}")).rejects.toThrow(/ENOSPC/);
  expect(await files(join(exchange, "outbox"))).toEqual([]);

  // The simulated responder writes inbox/ the same way.
  const cfg = config();
  await createProposalPipeline({ egress: createEgressBoundary(cfg).forRequest(input()) })(input(), model().deps);
  await expect(respondOnce(cfg.exchangeDir, "valid", flakyRename(100))).rejects.toThrow(/EPERM/);
  expect(await files(join(cfg.exchangeDir, "inbox"))).toEqual([]);
  expect(await respondOnce(cfg.exchangeDir, "valid", flakyRename(3))).toBe(1);
  expect((await files(join(cfg.exchangeDir, "inbox"))).every((name) => !name.endsWith(".tmp"))).toBe(true);
}, 10_000);
