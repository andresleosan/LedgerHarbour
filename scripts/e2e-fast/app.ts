import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, relative, resolve } from "node:path";

import { createPlaywrightServerEnv } from "../playwright-server";

/**
 * The fast browser run compiles the app once, from a copy, and serves that copy from several processes.
 *
 * The copy lives in .e2e-fast/ (ignored by git, outside the Docker context). Its own next.config.mjs, written here and
 * nowhere else, asks Next for a build that keeps NODE_ENV=development in the bundles, exactly as `next dev` does today.
 * The repository's next.config.ts, src/ and the production gate are not changed, and `next build` / `next start` in the
 * repository never see this folder.
 */
export const root = resolve(import.meta.dirname, "../..");
export const workspace = join(root, ".e2e-fast");
const nextBin = join(root, "node_modules/next/dist/bin/next");
const sources = ["src", "public", "package.json", "tsconfig.json", "next-env.d.ts", "next.config.ts"];

const copyConfig = `import { PHASE_PRODUCTION_BUILD } from "next/constants.js";
import { createNextConfig } from "./next.config.base.ts";

export default function config(phase) {
  const base = createNextConfig("test");
  return {
    ...base,
    typescript: { ignoreBuildErrors: true },
    eslint: { ignoreDuringBuilds: true },
    experimental: { ...base.experimental, ...(phase === PHASE_PRODUCTION_BUILD && { allowDevelopmentBuild: true }) },
  };
}
`;

function files(path: string): string[] {
  const full = join(root, path);
  if (!existsSync(full)) return [];
  const entries = readdirSync(full, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();
}

/** Changes when the app, its dependencies, Node or the build settings change. */
export function fingerprint(): string {
  const hash = createHash("sha256").update(process.version).update(copyConfig).update(JSON.stringify({ ...buildEnv(), PATH: "" }));
  const all = [...files("src"), ...files("public"), ...["package.json", "pnpm-lock.yaml", "tsconfig.json", "next.config.ts"].map((name) => join(root, name))];
  for (const file of all) hash.update(relative(root, file)).update("\0").update(readFileSync(file)).update("\0");
  return hash.digest("hex");
}

/** Copies the app's sources; anything else in `target` (the compiler's cache) stays. */
export function snapshot(target: string): void {
  mkdirSync(target, { recursive: true });
  for (const name of ["src", "public"]) rmSync(join(target, name), { recursive: true, force: true });
  for (const name of sources) {
    if (existsSync(join(root, name))) cpSync(join(root, name), join(target, name), { recursive: true, preserveTimestamps: true });
  }
  rmSync(join(target, "next.config.base.ts"), { force: true });
  renameSync(join(target, "next.config.ts"), join(target, "next.config.base.ts"));
  writeFileSync(join(target, "next.config.mjs"), copyConfig);
}

/** The whitelist of scripts/playwright-server.ts, with this server's port. No secret of the shell reaches the app. */
export function appEnv(port: number, environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const values = createPlaywrightServerEnv(environment);
  delete values.WATCHPACK_POLLING;
  return { ...values, NEXT_TELEMETRY_DISABLED: "1", ...(values.WORKER_HOST && { WORKER_HOST: `127.0.0.1:${port}` }) };
}

/** The same copy serves every folder: the reader's settings, with a new token each run, belong to the servers only. */
export function buildEnv(): NodeJS.ProcessEnv {
  return { ...appEnv(0, { ...process.env, LH_E2E_READER: undefined }), NODE_ENV: "development" };
}

export function next(args: string[], cwd: string, env: NodeJS.ProcessEnv, stdio: "inherit" | "ignore" | ["ignore", number, number]): ChildProcess {
  return spawn(process.execPath, [nextBin, ...args], { cwd, env, stdio, windowsHide: true });
}

export function finished(child: ChildProcess): Promise<number> {
  return new Promise((done) => child.on("exit", (code) => done(code ?? 1)));
}

export async function portIsFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const probe = createServer();
    probe.once("error", () => done(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => done(true)));
  });
}

export async function answers(port: number, child: ChildProcess, limit = 120_000): Promise<void> {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`The server of port ${port} stopped with code ${child.exitCode}.`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/login`, { signal: AbortSignal.timeout(limit) });
      await response.arrayBuffer();
      if (response.ok) return;
    } catch { /* not listening yet */ }
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`The server of port ${port} did not answer in ${limit / 1000} s.`);
}

interface ReportSuite {
  file?: string;
  suites?: ReportSuite[];
  specs?: Array<{ tests: Array<{ status: string; results: unknown[] }> }>;
}

/**
 * On a loaded machine Windows now and then refuses a socket (ERR_NO_BUFFER_SPACE, ENOBUFS) and a test fails with nothing
 * wrong in the app. Returns the spec files to run again when every failure of the report is of that kind; with any other
 * failure among them, or none at all, returns null and the run stays as it is.
 */
export function filesThatLostASocket(report: { suites: ReportSuite[]; errors?: unknown[] }): string[] | null {
  const lost = new Set<string>();
  let other = (report.errors?.length ?? 0) > 0;
  const visit = (suite: ReportSuite, file: string) => {
    for (const test of (suite.specs ?? []).flatMap((spec) => spec.tests)) {
      if (test.status !== "unexpected") continue;
      if (/ERR_NO_BUFFER_SPACE|ENOBUFS/.test(JSON.stringify(test.results))) lost.add(file);
      else other = true;
    }
    for (const inner of suite.suites ?? []) visit(inner, file);
  };
  for (const suite of report.suites) visit(suite, suite.file ?? "");
  return other || lost.size === 0 ? null : [...lost];
}
