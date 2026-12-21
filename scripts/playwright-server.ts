import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const testEnvironment: Record<string, string> = {
  NODE_ENV: "test",
  WATCHPACK_POLLING: "true",
  AUTH_MODE: "firebase",
  OCR_PROVIDER: "fake",
  STATEMENT_READER: "fake",
  PERSISTENCE_MODE: "memory",
  STORAGE_MODE: "local",
  RATE_LIMIT_MODE: "memory",
  LEDGERHARBOUR_PLAYWRIGHT_HARNESS: "true",
  NEXT_PUBLIC_FIREBASE_API_KEY: "playwright-public-api-key",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "playwright.firebaseapp.com",
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: "playwright-project",
  NEXT_PUBLIC_FIREBASE_APP_ID: "1:1234567890:web:playwrightapp",
  NEXT_PUBLIC_FIREBASE_TEST_ADAPTER: "true",
  PLATFORM_ADMIN_EMAILS: "platform-admin@example.com,platform-admin-mobile@example.com,platform-admin-panel@example.com,platform-admin-action@example.com,platform-admin-switcher@example.com,platform-admin-onboarding-workflow@example.com,platform-admin-onboarding-mobile@example.com,platform-admin-membership@example.com,platform-admin-membership-lifecycle@example.com",
};

/**
 * LH-082: tests/e2e/reader drives the local reader's queue with a reader simulated by the test. Its server reads statements
 * and invoices through the queue and opens the reader's routes on this host, behind a token made at random for the run
 * (LH_E2E_WORKER_TOKEN, set by playwright.config.ts); only the token's hash reaches the server. A queued invoice waits 45
 * seconds at most, so the spec can watch one run out of time.
 */
function readerEnvironment(environment: NodeJS.ProcessEnv): Record<string, string> {
  const token = environment.LH_E2E_WORKER_TOKEN;
  if (environment.LH_E2E_READER !== "worker" || !token) return {};
  return {
    STATEMENT_READER: "worker",
    OCR_PROVIDER: "worker",
    INVOICE_READ_TIMEOUT_SECONDS: "45",
    WORKER_HOST: "127.0.0.1:3100",
    WORKER_TOKEN_SHA256: createHash("sha256").update(token, "utf8").digest("hex"),
    READER_HYBRID_ALLOWED: "true",
  };
}

export function createPlaywrightServerEnv(environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const path = environment.PATH ?? environment.Path;
  const values = { ...testEnvironment, ...readerEnvironment(environment) };
  return (path ? { PATH: path, ...values } : values) as NodeJS.ProcessEnv;
}

export function spawnPlaywrightServer(environment: NodeJS.ProcessEnv = process.env): ChildProcess {
  const command = process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : "corepack";
  const args = process.platform === "win32"
    ? ["/d", "/s", "/c", "corepack pnpm dev --hostname 127.0.0.1 --port 3100"]
    : ["pnpm", "dev", "--hostname", "127.0.0.1", "--port", "3100"];
  return spawn(command, args, {
    env: createPlaywrightServerEnv(environment),
    stdio: "inherit",
  });
}

function isEntrypoint(): boolean {
  return process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
}

if (isEntrypoint()) {
  const server = spawnPlaywrightServer();
  server.on("exit", (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}
