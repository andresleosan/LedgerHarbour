/**
 * Measures each screen on a big invented business. Only runs when asked: LH_MEASURE_SCREENS=1. LH_MEASURE_DATA names a file
 * that keeps the filled database between runs. It writes the table to LH_MEASURE_OUT, and what each screen answered to the
 * folder LH_MEASURE_ANSWERS, so the answers of two versions of the code can be compared file by file.
 */
import { mkdirSync, writeFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("pg", async () => ({ Pool: (await import("./metered-pool")).MeteredPool }));

import { pinDate } from "../../acceptance/harness";
import { BIG, SMALL } from "./big-business";
import { drawPage, drawShell, SERVER_PAGES } from "./pages";
import { screens } from "./requests";
import { openScreensWorld, type ScreensWorld } from "./world";

const DELAY_MS = Number(process.env.LH_MEASURE_DELAY ?? 15);

/** Ids made during the run are named by their order, so two runs over the same database write the same text. */
function plainText(value: unknown): string {
  const ids = new Map<string, string>();
  const seen = new WeakSet<object>();
  const text = JSON.stringify(value, (key, inner: unknown) => {
    if (typeof inner === "function") return `[${inner.name}]`;
    if (typeof inner === "symbol") return String(inner);
    if (inner instanceof Map) return [...inner];
    if (typeof inner === "object" && inner !== null && "$$typeof" in inner && "props" in inner) {
      const { type, key: name, props } = inner as unknown as { type: unknown; key: unknown; props: unknown };
      return { type: typeof type === "function" ? `[${type.name}]` : String(type), key: name, props };
    }
    if (key === "_owner" || key === "_store" || key === "_debugInfo") return undefined;
    if (typeof inner === "object" && inner !== null) { if (seen.has(inner) && Object.keys(inner).length > 40) return "[again]"; seen.add(inner); }
    return inner;
  }, 1) ?? "";
  return text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => ids.get(id) ?? (ids.set(id, `id-${ids.size}`), ids.get(id)!));
}

describe.skipIf(!process.env.LH_MEASURE_SCREENS)("each screen of a big business", () => {
  let restore: () => void;
  const worlds: Record<string, ScreensWorld> = {};
  beforeAll(async () => {
    restore = pinDate("2026-12-20T10:00:00Z");
    for (const [name, size] of Object.entries({ small: SMALL, big: BIG })) worlds[name] = await openScreensWorld(size, process.env.LH_MEASURE_DATA && `${process.env.LH_MEASURE_DATA}-${name}`);
  }, 1_800_000);
  afterAll(async () => { for (const world of Object.values(worlds)) await world.close(); restore(); });

  it("is measured", async () => {
    type Row = { screen: string; what: string; queries: number; small: number; rows: number; cpu: number; waited: number; kb: number };
    const rows: Row[] = [];
    const details: string[] = [];
    const only = process.env.LH_MEASURE_ONLY;
    const folder = process.env.LH_MEASURE_ANSWERS;
    if (folder) mkdirSync(folder, { recursive: true });
    let answered: unknown = null;
    const measure = async (screen: string, what: string, run: (world: ScreensWorld) => Promise<number>) => {
      if (only && !`${screen} ${what}`.includes(only)) return;
      const few = worlds.small;
      few.enter();
      await run(few);
      few.meter.reset();
      await run(few);
      const { big } = worlds;
      big.enter();
      await run(big);
      big.meter.reset();
      const started = performance.now();
      const bytes = await run(big);
      const cpu = performance.now() - started - big.meter.databaseMs;
      const asked = [...big.meter.asked];
      if (folder) writeFileSync(`${folder}/${`${screen} ${what}`.replace(/[^a-z0-9]+/gi, "_").slice(0, 90)}.json`, plainText(answered));
      if (only) {
        const times = new Map<string, { n: number; rows: number }>();
        for (const { sql, rows: found } of asked) { const key = sql.replace(/\s+/g, " ").replace(/select .*? from/, "select … from").slice(0, 230); const at = times.get(key) ?? { n: 0, rows: 0 }; at.n += 1; at.rows += found; times.set(key, at); }
        details.push([what, asked.length, "\n" + [...times].sort((a, b) => b[1].n - a[1].n).map(([key, at]) => `${at.n}× ${at.rows} rows  ${key}`).join("\n")].join(" "));
      }
      big.meter.delayMs = DELAY_MS;
      const sent = performance.now();
      await run(big);
      const waited = performance.now() - sent;
      big.meter.delayMs = 0;
      rows.push({ screen, what, queries: asked.length, small: few.meter.asked.length, rows: asked.reduce((sum, one) => sum + one.rows, 0), cpu: Math.round(cpu), waited: Math.round(waited), kb: Math.round(bytes / 1024) });
    };
    await measure("(marco)", "layout", async () => { answered = await drawShell(); return 0; });
    for (const page of SERVER_PAGES) await measure(page.name, "página", async (world) => { answered = await drawPage(page, world.world.businessId); return 0; });
    for (const { name } of screens("", worlds.big.books)) {
      const stepsOf = (world: ScreensWorld) => screens(world.world.base, world.books).find((screen) => screen.name === name)!.steps;
      for (const [step, urls] of stepsOf(worlds.big).entries()) {
        for (const index of urls.keys()) {
          await measure(name, `${step + 1}) ${urls[index].replace(worlds.big.world.base, "").replace(worlds.big.books.yearId, "{año}")}`, async (world) => {
            const answer = await world.world.call("GET", stepsOf(world)[step][index]);
            answered = answer.body;
            if (answer.status !== 200) details.push(`${urls[index]} answered ${answer.status}: ${answer.text.slice(0, 200)}`);
            return answer.bytes.byteLength;
          });
        }
      }
    }
    const table = ["| Pantalla | Petición | Consultas (72 mov.) | Consultas (1.500 mov.) | Filas leídas | CPU ms | Espera ms a 15 ms/consulta | KB |", "|---|---|---:|---:|---:|---:|---:|---:|", ...rows.map((row) => `| ${row.screen} | \`${row.what}\` | ${row.small} | ${row.queries} | ${row.rows} | ${row.cpu} | ${row.waited} | ${row.kb} |`)].join("\n");
    if (process.env.LH_MEASURE_OUT) writeFileSync(process.env.LH_MEASURE_OUT, [...details, table].join("\n\n"));
    expect(rows.length).toBeGreaterThan(0);
  }, 1_800_000);
});

