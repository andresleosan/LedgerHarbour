/**
 * Random years: whatever order the owner does things in, the books must agree with a small model of their own after every step.
 *
 * The short run is part of the suite. The long one is the same file with more seeds, more steps or PostgreSQL (PGlite):
 *   RANDOM_YEAR_SEEDS=100-180 RANDOM_YEAR_STEPS=150 corepack pnpm test:fast tests/acceptance/random-year.test.ts
 *   RANDOM_YEAR_MODE=postgres RANDOM_YEAR_SEEDS=1-6 RANDOM_YEAR_STEPS=60 corepack pnpm test:fast tests/acceptance/random-year.test.ts
 */
import { afterEach, expect, it, vi } from "vitest";
vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});
import type { AcceptanceMode } from "./harness";
import { KNOWN, Machine, lab, rng } from "./random-year";

const [first, last = first] = (process.env.RANDOM_YEAR_SEEDS ?? "1-8").split("-").map(Number);
const SEEDS = Array.from({ length: last - first + 1 }, (_, index) => first + index);
const STEPS = Number(process.env.RANDOM_YEAR_STEPS ?? 60);
const MODE: AcceptanceMode = process.env.RANDOM_YEAR_MODE === "postgres" ? "postgres" : "memory";
const SHOW = new Set((process.env.RANDOM_YEAR_SHOW ?? "").split(","));
const known = Object.fromEntries(Object.keys(KNOWN).map((flag) => [flag, !SHOW.has(flag)])) as typeof KNOWN;

afterEach(() => { vi.useRealTimers(); });

it.each(SEEDS)("the books agree after every step of a random year, seed %i", async (seed) => {
  const l = await lab(MODE, seed % 2 === 0);
  const machine = new Machine(l, rng(seed), known, seed % 2 === 0);
  try {
    for (let step = 0; step < STEPS; step += 1) await machine.step();
    await machine.checkReports();
  } catch (error) {
    throw new Error(`seed ${seed}, step ${machine.log.length}\n${(error as Error).message}\n--- last steps\n${machine.log.slice(-14).join("\n")}`);
  } finally {
    await l.w.close();
  }
  expect(machine.log).toHaveLength(STEPS);
}, 600_000);
