import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, freemem } from "node:os";
import { join } from "node:path";

import { webkit } from "@playwright/test";

import { answers, appEnv, buildEnv, filesThatLostASocket, fingerprint, finished, next, portIsFree, root, snapshot, workspace } from "./app";
import { plainCookies } from "./plain-cookies";

/**
 * pnpm test:e2e:fast [--servers=N] [--rebuild] [any argument of `playwright test`]
 *
 * With --engine=webkit (pnpm test:e2e:webkit) the main tasks run on an iPhone with Safari's engine: playwright.webkit.config.ts.
 *
 * One compiled copy of the app, N servers with their own memory (ports 3200 and up; LH_E2E_FAST_PORT moves them) and N
 * workers, each worker talking to its own server. `pnpm test:e2e` and CI are not affected.
 */
const app = join(workspace, "app");
const logs = join(workspace, "logs");
const report = join(workspace, "results.json");
const stamp = join(app, ".next", "lh-fingerprint");
const args = process.argv.slice(2);
const own = (name: string) => args.find((argument) => argument.startsWith(`--${name}=`))?.split("=")[1];
const passed = args.filter((argument) => !/^--(servers=|engine=|rebuild$)/.test(argument));
const firstPort = Number(process.env.LH_E2E_FAST_PORT) || 3200;
// About four threads and 2 GB for each server with its browser.
const fits = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 4), Math.floor(freemem() / 2 ** 31)));
const onIphone = own("engine") === "webkit";
const servers = Number(own("servers")) || fits;
const seconds = (from: number) => `${((Date.now() - from) / 1000).toFixed(0)} s`;

// Same rule as playwright.config.ts: the reader's folder, and only it, runs with the reader's queue on.
if (!process.env.LH_E2E_READER && passed.some((argument) => /tests[\\/]e2e[\\/]reader/.test(argument))) process.env.LH_E2E_READER = "worker";
if (process.env.LH_E2E_READER === "worker" && !process.env.LH_E2E_WORKER_TOKEN) process.env.LH_E2E_WORKER_TOKEN = randomBytes(32).toString("base64url");

const running: ChildProcess[] = [];
const stop = () => { for (const child of running) child.kill(); };
process.on("exit", stop);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(130));

async function compile(): Promise<void> {
  const current = fingerprint();
  if (!args.includes("--rebuild") && existsSync(stamp) && readFileSync(stamp, "utf8") === current) {
    console.log("The compiled copy is up to date.");
    return;
  }
  const start = Date.now();
  rmSync(stamp, { force: true });
  snapshot(app);
  const log = join(logs, "build.log");
  const output = openSync(log, "w");
  const build = next(["build"], app, buildEnv(), ["ignore", output, output]);
  running.push(build);
  if (await finished(build) !== 0) throw new Error(`The copy did not compile. See ${log}\n${readFileSync(log, "utf8").slice(-3000)}`);
  // A file edited while it compiled belongs to the next run: the stamp is the one read before copying.
  writeFileSync(stamp, current);
  console.log(`Compiled in ${seconds(start)}.`);
}

async function main(): Promise<number> {
  if (onIphone && process.env.LH_E2E_STAND_IN !== "chromium" && !existsSync(webkit.executablePath())) {
    throw new Error("Safari's engine is not installed. Once, if you want it: corepack pnpm exec playwright install webkit");
  }
  mkdirSync(logs, { recursive: true });
  const ports = Array.from({ length: servers }, (_, index) => firstPort + index);
  for (const port of ports) {
    if (!await portIsFree(port)) throw new Error(`Port ${port} is in use: is another fast run going? Set LH_E2E_FAST_PORT to use other ports.`);
  }
  await compile();
  const started = ports.map((port) => {
    const log = openSync(join(logs, `server-${port}.log`), "w");
    // Idle connections stay open for a test's whole life: fewer sockets, and no request meets one that is closing.
    return next(["start", "--hostname", "127.0.0.1", "--port", String(port), "--keepAliveTimeout", "120000"], app, appEnv(port), ["ignore", log, log]);
  });
  running.push(...started);
  await Promise.all(started.map((child, index) => answers(ports[index], child)));
  // Fifty ports up: playwright.webkit.config.ts looks for them there.
  if (onIphone) await Promise.all(ports.map((port) => plainCookies(port + 50, port)));
  console.log(`${servers} servers ready on ports ${ports[0]} to ${ports.at(-1)}.`);
  const start = Date.now();
  const playwright = (what: string[]) => {
    rmSync(report, { force: true });
    const tests = spawn(process.execPath, [join(root, "node_modules/@playwright/test/cli.js"), "test", "--config", onIphone ? "playwright.webkit.config.ts" : "playwright.fast.config.ts", ...what], {
      cwd: root, stdio: "inherit", env: { ...process.env, LH_E2E_FAST_SERVERS: String(servers), LH_E2E_FAST_PORT: String(firstPort) },
    });
    running.push(tests);
    return finished(tests);
  };
  let code = await playwright(passed);
  const again = code !== 0 && existsSync(report) ? filesThatLostASocket(JSON.parse(readFileSync(report, "utf8"))) : null;
  if (again) {
    console.log(`\nEvery failure above is a socket Windows refused (ERR_NO_BUFFER_SPACE), not the app. Running again, once: ${again.join(", ")}\n`);
    code = await playwright(again.map((file) => file.replaceAll("\\", "/").replace(/[.]/g, "\\.")));
  }
  console.log(`Browser tests: ${seconds(start)}.`);
  return code;
}

try {
  process.exit(await main());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
