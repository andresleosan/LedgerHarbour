import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fsp from "node:fs/promises";
import { basename, join, win32 } from "node:path";
import { z } from "zod";

// Borradores cifrados con DPAPI del usuario actual de Windows: solo esa cuenta, en
// ese equipo, puede descifrarlos. DPAPI también detecta manipulación.

export const DRAFT_EXTENSION = ".lhdraft";
export const DEFAULT_DRAFT_TTL_MS = 30 * 24 * 3600000;
const MAGIC = "lh-draft";
// Atadura extra al propósito: otro programa del mismo usuario no lo confunde con sus datos.
const ENTROPY = Buffer.from("LedgerHarbour.Draft.v1", "utf8").toString("base64");

export interface Protector {
  protect(plain: Buffer): Promise<Buffer>;
  unprotect(sealed: Buffer): Promise<Buffer>;
}

export class DpapiUnavailableError extends Error {
  readonly name = "DpapiUnavailableError";
  constructor() {
    super("DPAPI is only available on Windows: drafts cannot be encrypted on this platform");
  }
}

type Runner = (script: string, input: string) => Promise<string>;

/**
 * PowerShell de Windows por su ruta absoluta (%SystemRoot%), nunca por PATH: un
 * powershell.exe en otra carpeta del PATH vería el borrador en claro.
 */
export function powershellPath(env: NodeJS.ProcessEnv = process.env) {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? "C:\\Windows";
  return win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function powershell(script: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      powershellPath(),
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    const out: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.resume();
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve(Buffer.concat(out).toString("utf8").trim())
        : reject(new Error("DPAPI call failed")),
    );
    // One that is ended before it reads (an antivirus) must not take the reader with it.
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}

function script(method: "Protect" | "Unprotect") {
  return [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())",
    `$e=[Convert]::FromBase64String('${ENTROPY}')`,
    `$o=[System.Security.Cryptography.ProtectedData]::${method}($in,$e,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    "[Console]::Out.Write([Convert]::ToBase64String($o))",
  ].join(";");
}

/** DPAPI del usuario actual vía PowerShell. `run` es inyectable para pruebas. */
export function dpapiProtector(
  platform: NodeJS.Platform = process.platform,
  run: Runner = powershell,
): Protector {
  const call = async (method: "Protect" | "Unprotect", data: Buffer) => {
    if (platform !== "win32") throw new DpapiUnavailableError();
    const result = await run(script(method), data.toString("base64"));
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(result)) throw new Error("DPAPI call failed");
    return Buffer.from(result, "base64");
  };
  return {
    protect: (plain) => call("Protect", plain),
    unprotect: (sealed) => call("Unprotect", sealed),
  };
}

const headerSchema = z.strictObject({
  format: z.literal(MAGIC),
  version: z.literal(1),
  expiresAt: z.iso.datetime(),
  sealed: z.base64(),
});
const innerSchema = z.strictObject({
  format: z.literal(MAGIC),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  draft: z.unknown(),
});

export interface DraftOptions {
  protector?: Protector;
  now?: () => Date;
  ttlMs?: number;
}

export class DraftExpiredError extends Error {
  readonly name = "DraftExpiredError";
}

/** Cifra y guarda un borrador nuevo en `dir`. Devuelve su ruta. */
export async function saveDraft(dir: string, draft: unknown, options: DraftOptions = {}) {
  const protector = options.protector ?? dpapiProtector();
  const now = (options.now ?? (() => new Date()))();
  const expiresAt = new Date(now.getTime() + (options.ttlMs ?? DEFAULT_DRAFT_TTL_MS)).toISOString();
  const inner = JSON.stringify({ format: MAGIC, createdAt: now.toISOString(), expiresAt, draft });
  const sealed = await protector.protect(Buffer.from(inner, "utf8"));
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, randomUUID() + DRAFT_EXTENSION);
  const header = { format: MAGIC, version: 1, expiresAt, sealed: sealed.toString("base64") };
  await fsp.writeFile(path, JSON.stringify(header), { flag: "wx", mode: 0o600 });
  return path;
}

/** Descifra un borrador. Falla si está caducado, manipulado o es de otro usuario. */
export async function loadDraft(path: string, options: DraftOptions = {}): Promise<unknown> {
  const protector = options.protector ?? dpapiProtector();
  const now = (options.now ?? (() => new Date()))();
  const header = headerSchema.parse(JSON.parse(await fsp.readFile(path, "utf8")));
  const inner = innerSchema.parse(
    JSON.parse((await protector.unprotect(Buffer.from(header.sealed, "base64"))).toString("utf8")),
  );
  // La caducidad válida es la cifrada: la cabecera solo sirve para purgar sin descifrar.
  if (inner.expiresAt !== header.expiresAt) throw new Error("Draft header was altered");
  if (Date.parse(inner.expiresAt) <= now.getTime()) throw new DraftExpiredError("Draft expired");
  return inner.draft;
}

/**
 * Borra los borradores caducados de `dir` (sin descifrarlos). Un archivo .lhdraft
 * con la cabecera dañada se borra cuando su fecha de modificación supera la caducidad.
 */
export async function purgeExpiredDrafts(dir: string, options: DraftOptions = {}) {
  const now = (options.now ?? (() => new Date()))().getTime();
  const ttl = options.ttlMs ?? DEFAULT_DRAFT_TTL_MS;
  let names: string[];
  try {
    names = await fsp.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  let removed = 0;
  for (const name of names) {
    if (!name.endsWith(DRAFT_EXTENSION) || basename(name) !== name) continue;
    const path = join(dir, name);
    let expires: number;
    try {
      expires = Date.parse(headerSchema.parse(JSON.parse(await fsp.readFile(path, "utf8"))).expiresAt);
    } catch {
      expires = (await fsp.stat(path)).mtimeMs + ttl;
    }
    if (expires <= now) {
      await fsp.rm(path, { force: true });
      removed++;
    }
  }
  return removed;
}
