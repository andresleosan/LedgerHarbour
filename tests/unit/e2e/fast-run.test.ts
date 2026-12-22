import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createNextConfig } from "../../../next.config";
import { appEnv, filesThatLostASocket, workspace } from "../../../scripts/e2e-fast/app";
import { isDeterministicTestEnvironment } from "../../../src/modules/auth/runtime-mode";
import { assertProductionConfiguration } from "../../../src/modules/config/production-gate";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

describe("the compiled copy of pnpm test:e2e:fast stays out of production", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("only the copy's own configuration asks for a development build", () => {
    expect(read("next.config.ts")).not.toContain("allowDevelopmentBuild");
    for (const mode of ["production", "development", "test"]) expect(createNextConfig(mode).experimental).not.toHaveProperty("allowDevelopmentBuild");
    expect(JSON.parse(read("package.json")).scripts).toMatchObject({ build: "next build", start: "next start", "test:e2e": "playwright test", test: "vitest run" });
  });

  it("the copy is neither committed nor sent to Docker", () => {
    expect(workspace.replaceAll("\\", "/")).toMatch(/\/\.e2e-fast$/);
    expect(read(".gitignore").split(/\r?\n/)).toContain(".e2e-fast/");
    const docker = read(".dockerignore").split(/\r?\n/);
    expect(docker[0]).toBe("**");
    expect(docker).not.toContain("!.e2e-fast/");
  });

  it("its environment has no secret of the shell, and as production it is refused", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://user:password@database.internal/app");
    const environment = appEnv(3205);
    expect(environment).toMatchObject({ NODE_ENV: "test", PERSISTENCE_MODE: "memory", AUTH_MODE: "firebase" });
    expect(environment).not.toHaveProperty("DATABASE_URL");
    const production = { ...environment, NODE_ENV: "production" } as NodeJS.ProcessEnv;
    expect(() => assertProductionConfiguration(production)).toThrow("Production configuration is invalid.");
    expect(isDeterministicTestEnvironment(production)).toBe(false);
  });

  it("gives each server its own address in the reader's queue", () => {
    vi.stubEnv("LH_E2E_READER", "worker");
    vi.stubEnv("LH_E2E_WORKER_TOKEN", "made-up-token-for-this-test-only-0000000000");
    expect(appEnv(3205).WORKER_HOST).toBe("127.0.0.1:3205");
  });
});

describe("a socket refused by Windows", () => {
  const failed = (message: string) => ({ tests: [{ status: "unexpected", results: [{ errors: [{ message }] }] }] });
  const passed = { tests: [{ status: "expected", results: [{ errors: [] }] }] };
  const socket = failed("console.error /login: Failed to load resource: net::ERR_NO_BUFFER_SPACE");

  it("sends its whole spec file to a second run", () => {
    expect(filesThatLostASocket({ suites: [{ file: "a.spec.ts", specs: [passed], suites: [{ specs: [socket, socket] }] }, { file: "b.spec.ts", specs: [passed] }] })).toEqual(["a.spec.ts"]);
  });

  it("never excuses another failure", () => {
    expect(filesThatLostASocket({ suites: [{ file: "a.spec.ts", specs: [socket] }, { file: "b.spec.ts", specs: [failed("expected 1, received 2")] }] })).toBeNull();
    expect(filesThatLostASocket({ suites: [{ file: "a.spec.ts", specs: [passed] }] })).toBeNull();
    expect(filesThatLostASocket({ suites: [{ file: "a.spec.ts", specs: [socket] }], errors: [{ message: "a file did not load" }] })).toBeNull();
  });
});
