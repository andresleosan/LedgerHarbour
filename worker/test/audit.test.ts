import { randomUUID } from "node:crypto";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { auditCheckCommand, auditCommand } from "../src/audit/commands.ts";
import { createAuditTrail } from "../src/audit/trail.ts";
import { readerIdentity } from "../src/audit/version.ts";
import type { AuditStep } from "../src/double/types.ts";
import { DEFAULT_EGRESS_CONFIG, type EgressConfig } from "../src/egress/config.ts";
import { createEgressLedger } from "../src/egress/ledger.ts";

// Everything here is invented.
const SECRET = "Inventada Pruebas Ltd 1,234.56";
let root: string;
let egress: EgressConfig;
let config: { dataDir: string; egress: EgressConfig };
let clock: number;
let warned: string[];
const now = () => new Date((clock += 1000));
const file = () => join(root, "datos", "auditoria", "auditoria-2026.jsonl");
const lines = async () => (await readFile(file(), "utf8")).split("\n").filter(Boolean);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lh-audit-"));
  egress = {
    ...DEFAULT_EGRESS_CONFIG, mode: "hybrid", approval: "auto", stateDir: join(root, "Salida"), exchangeDir: join(root, "Intercambio"),
    responder: { kind: "codex", timeoutMs: 1000, maxAttempts: 1 },
  };
  config = { dataDir: join(root, "datos"), egress };
  clock = Date.parse("2026-12-20T10:00:00.000Z");
  warned = [];
});
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));

const trailOf = (over: Partial<EgressConfig> = {}) =>
  createAuditTrail({
    dir: join(config.dataDir, "auditoria"), egress: { ...egress, ...over }, workerId: "pc-prueba", reader: readerIdentity(),
    models: ["Qwen-Inventado", "Muse-Inventado"], now, log: { info: () => undefined, warn: (event) => void warned.push(event) },
  });
/** A clean packet leaves, as the boundary notes it. */
async function leave() {
  const id = randomUUID();
  const { sha256 } = await createEgressLedger(egress.stateDir).append({ at: now().toISOString(), id, transport: "codex", reason: "document", approval: "auto", packet: "[PERSONA_1] " + id });
  return { id, sha256 };
}
const step = (over: Partial<AuditStep>): AuditStep => ({ step: "read", where: "local", by: "Qwen-Inventado", startedAt: "2026-12-20T10:00:00.000Z", ms: 5, ok: true, ...over });
type Trail = ReturnType<typeof trailOf>;
function job(trail: Trail, steps: AuditStep[], forPerson: string[] = []) {
  const audit = trail.open({ jobId: randomUUID(), kind: "invoice_read", attempt: 1, privacy: "hybrid", scope: "a".repeat(32) });
  audit.document({ sha256: "b".repeat(64), bytes: 1234, mimeType: "application/pdf" });
  for (const one of steps) audit.step(one);
  audit.close({ result: "ok", failure: null, forPerson });
}
async function run(work: (trail: Trail) => unknown, over?: Partial<EgressConfig>) {
  const trail = trailOf(over);
  await trail.start();
  await work(trail);
  await trail.stop();
}
async function check() {
  const said: string[] = [];
  const io = { out: (text: string) => void said.push(text), err: (text: string) => void said.push(text) };
  return { code: await auditCheckCommand(config, io), text: said.join("\n") };
}

it("notes jobs, packets and settings, checks out, and says it in plain Spanish", async () => {
  await leave(); // Before the history existed.
  await run(async (trail) => {
    const packet = await leave();
    job(trail, [
      step({}),
      step({ by: "Muse-Inventado" }),
      step({ step: "find_private", hidden: { PERSONA: 2, CUENTA: 1 } }),
      step({ step: "send", where: "external", by: "Codex", packets: [packet] }),
    ], ["total", "lines[1].net"]);
    // Leaves with no job saying so, as a line approved from another window.
    await leave();
  });
  await run(() => undefined, { mode: "local" });
  const good = await check();
  expect(good.text).toContain("Completo, sin cambios");
  expect(good.text).toContain("1 paquete salió antes de que existiera este historial");
  expect(good.code).toBe(0);

  const said: string[] = [];
  const csv = join(root, "a.csv");
  const io = { out: (text: string) => void said.push(text), err: () => undefined };
  expect(await auditCommand(config, { from: "2026-12-20", to: "2026-12-21", csv: null, json: null }, io)).toBe(0);
  const text = said.join("\n");
  for (const part of ["Leído por Muse-Inventado en este PC", "Tapados antes de salir: 2 nombres, 1 cuenta", "Enviado a OpenAI (ChatGPT, con Codex): 1 paquete", "total y línea 2 (neto)", "Cambió desde el arranque anterior: modo"])
    expect(text).toContain(part);
  expect(text.match(/Salida de texto limpio/g)).toHaveLength(2);
  expect(await auditCommand(config, { from: null, to: null, csv, json: null }, io)).toBe(0);
  expect((await readFile(csv, "utf8")).trim().split("\r\n")).toHaveLength(1 + (await lines()).length);
  expect(await auditCommand(config, { from: null, to: null, csv, json: null }, io)).toBe(1);
});

it("tells a changed, a removed and a missing last record", async () => {
  await run((trail) => {
    job(trail, [step({})]);
    job(trail, [step({})]);
  });
  const whole = await lines();
  const write = (list: string[]) => writeFile(file(), list.join("\n") + "\n");

  await write(whole.map((line, i) => (i === 1 ? line.replace('"bytes":1234', '"bytes":1235') : line)));
  expect(await check()).toMatchObject({ code: 1, text: expect.stringContaining("línea 2: la anotación está cambiada") });
  await write(whole.filter((_, i) => i !== 1));
  expect(await check()).toMatchObject({ code: 1, text: expect.stringContaining("falta 1 anotación antes de esta") });
  await write(whole.slice(0, -1));
  expect(await check()).toMatchObject({ code: 1, text: expect.stringContaining("alta 1 anotación al final") });
  // The reader goes on, and the gap stays in sight.
  await run(() => undefined);
  expect(await check()).toMatchObject({ code: 1, text: expect.stringContaining("falta 1 anotación antes de esta") });
});

it("goes on after a line cut by a crash, and says so", async () => {
  await run((trail) => job(trail, [step({})]));
  await appendFile(file(), '{"at":"2026-12-20T10');
  expect(await check()).toMatchObject({ code: 0, text: expect.stringContaining("quedó a medias") });
  await run((trail) => job(trail, [step({})]));
  expect(warned).toContain("audit_recovered");
  expect(await check()).toMatchObject({ code: 0, text: expect.stringContaining("quedó a medias") });
});

it("never writes content: what does not fit is left out and counted", async () => {
  await run((trail) => {
    job(trail, [step({ by: SECRET, failure: SECRET, fields: [SECRET, "total"], hidden: { [SECRET]: 2 }, packets: [{ id: SECRET, sha256: SECRET }] })], [SECRET, "supplier"]);
    const bad = trail.open({ jobId: SECRET, kind: "invoice_read", attempt: 1, privacy: "local", scope: SECRET });
    bad.close({ result: "ok", failure: null, forPerson: [] });
  });
  const text = await readFile(file(), "utf8");
  expect(text).not.toContain("Inventada");
  expect(text).toContain('"OTRO":2');
  expect(text).toContain('"type":"incomplete"');
  expect(warned).toContain("audit_record_incomplete");
  expect((await check()).code).toBe(0);
});

it("finds a packet that only one of the two logs has", async () => {
  await run(async () => {
    await leave();
    await leave();
  });
  const path = createEgressLedger(egress.stateDir).path;
  const [first] = (await readFile(path, "utf8")).split("\n");
  await writeFile(path, first + "\n");
  expect(await check()).toMatchObject({ code: 1, text: expect.stringContaining("no está igual en el registro de salida") });
});

it("keeps records in memory while they cannot be written", async () => {
  await writeFile(join(root, "datos"), "");
  const trail = trailOf();
  await trail.start();
  job(trail, [step({})]);
  expect(trail.problem()).toMatchObject({ reason: "write" });
  await rm(join(root, "datos"));
  await trail.stop();
  expect(trail.problem()).toBeNull();
  expect(await lines()).toHaveLength(3);
  expect((await check()).code).toBe(0);
});
