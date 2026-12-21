import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  powershellPath,
  DpapiUnavailableError,
  DraftExpiredError,
  dpapiProtector,
  loadDraft,
  purgeExpiredDrafts,
  saveDraft,
  type Protector,
} from "../src/drafts.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lh-drafts-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Protector falso: XOR con una clave del «usuario». Otro usuario no puede abrirlo. */
function fakeProtector(user = 7): Protector {
  const flip = (data: Buffer, key: number) => Buffer.from(data.map((b) => b ^ key));
  return {
    protect: async (plain) => Buffer.concat([Buffer.from([user]), flip(plain, user)]),
    async unprotect(sealed) {
      if (sealed[0] !== user) throw new Error("Key not valid for use in specified state");
      return flip(sealed.subarray(1), user);
    },
  };
}
const draft = { output: { supplier: "PRIVATE Ltd", total: "876.54" }, status: "pending_review" };
const at = (iso: string) => () => new Date(iso);

it("saves drafts encrypted and loads them back for the same user", async () => {
  const protector = fakeProtector();
  const path = await saveDraft(dir, draft, { protector, now: at("2026-03-01T00:00:00Z") });
  expect(path.endsWith(".lhdraft")).toBe(true);
  const text = await readFile(path, "utf8");
  expect(text).not.toMatch(/PRIVATE|876\.54|pending_review/);
  expect(await loadDraft(path, { protector, now: at("2026-03-02T00:00:00Z") })).toEqual(draft);
  await expect(loadDraft(path, { protector: fakeProtector(9) })).rejects.toThrow();
});

it("expired drafts cannot be loaded and are purged; tampered headers are detected", async () => {
  const protector = fakeProtector();
  const ttlMs = 30 * 86400000;
  const old = await saveDraft(dir, draft, { protector, now: at("2026-01-01T00:00:00Z"), ttlMs });
  const fresh = await saveDraft(dir, draft, { protector, now: at("2026-03-01T00:00:00Z"), ttlMs });
  const now = at("2026-03-05T00:00:00Z");
  await expect(loadDraft(old, { protector, now })).rejects.toBeInstanceOf(DraftExpiredError);
  // Alargar la caducidad en la cabecera no sirve: la válida va cifrada.
  const header = JSON.parse(await readFile(old, "utf8"));
  await writeFile(old, JSON.stringify({ ...header, expiresAt: "2027-01-01T00:00:00.000Z" }));
  await expect(loadDraft(old, { protector, now })).rejects.toThrow(/altered/);
  await writeFile(old, JSON.stringify(header));
  const broken = join(dir, "broken.lhdraft");
  await writeFile(broken, "not json");
  await utimes(broken, new Date("2025-01-01"), new Date("2025-01-01"));
  await writeFile(join(dir, "keep.txt"), "not a draft");
  expect(await purgeExpiredDrafts(dir, { now, ttlMs })).toBe(2);
  expect((await readdir(dir)).sort()).toEqual([fresh.split(/[\\/]/).pop(), "keep.txt"].sort());
  expect(await purgeExpiredDrafts(join(dir, "missing"))).toBe(0);
});

it("without DPAPI the protector fails clearly and nothing is written", async () => {
  const protector = dpapiProtector("linux", async () => {
    throw new Error("must not run");
  });
  await expect(saveDraft(dir, draft, { protector })).rejects.toBeInstanceOf(DpapiUnavailableError);
  expect(await readdir(dir)).toEqual([]);
});

it("the DPAPI protector passes data through PowerShell ProtectedData for the current user", async () => {
  const scripts: string[] = [];
  const protector = dpapiProtector("win32", async (script, input) => {
    scripts.push(script);
    return Buffer.from(input, "base64").reverse().toString("base64");
  });
  const sealed = await protector.protect(Buffer.from("hola"));
  expect((await protector.unprotect(sealed)).toString()).toBe("hola");
  expect(scripts[0]).toMatch(/ProtectedData\]::Protect\(.*CurrentUser/);
  expect(scripts[1]).toMatch(/ProtectedData\]::Unprotect\(/);
  const bad = dpapiProtector("win32", async () => "not base64 !");
  await expect(bad.protect(Buffer.from("x"))).rejects.toThrow();
});

it.runIf(process.platform === "win32")(
  "real DPAPI round trip on Windows",
  async () => {
    const protector = dpapiProtector();
    const path = await saveDraft(dir, draft, { protector });
    expect(await loadDraft(path, { protector })).toEqual(draft);
  },
  30000,
);

it("calls Windows PowerShell by its full path under SystemRoot, never through PATH", () => {
  expect(powershellPath({ SystemRoot: "D:\\Win" })).toBe(
    "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  expect(powershellPath({})).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
});
