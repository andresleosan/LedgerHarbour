/** What used to leave a wrong, lost or double entry in the books without a word, one test each (critique of 24-12-2026). */
import { afterEach, expect, it, vi } from "vitest";
vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});
import { buildSyntheticTemplate, SYNTHETIC_HEADINGS } from "../fixtures/workbook/synthetic-template";
import { XLSX } from "./books";
import { balances, bill, closeLab, lab, movementCalled, movements, purchase, review, statement, type Lab } from "./guard-lab";

let l: Lab | undefined;
vi.setConfig({ testTimeout: 60_000 });
afterEach(async () => { await closeLab(l); l = undefined; });

it("a saved rule leaves the payment of a waiting invoice for the person", async () => {
  l = await lab("S1");
  await l.w.ok("POST", `${l.w.base}/bank/rules`, { descriptionContains: "HARBOUR STATIONERS", headingId: l.books.headings["Phone"] });
  await purchase(l, bill("RULE", "2026-03-20", 10_000, { supplier: "Harbour Stationers", heading: "Phone" }));
  const imported = await statement(l, "2026-03-01", "2026-03-31", [
    { date: "2026-03-25", narrative: "HARBOUR STATIONERS", amountPence: -10_000 },
  ]);
  expect(imported.body).toMatchObject({ imported: 1, codedByRules: 0 });
  expect((await balances(l))["expense.office"]).toBe(10_000);
  const queue = await review(l);
  expect(queue.lines).toHaveLength(1);
  expect(queue.proposals[queue.lines[0].movementId].choice.kind).toBe("invoice");
  // With nothing of theirs waiting, the rule files the line as always.
  await l.w.ok("POST", `${l.w.base}/review/${queue.lines[0].movementId}`, { choice: queue.proposals[queue.lines[0].movementId].choice });
  const next = await statement(l, "2026-04-01", "2026-04-30", [{ date: "2026-04-25", narrative: "HARBOUR STATIONERS", amountPence: -2_500 }], { openingPence: -10_000 });
  expect(next.body).toMatchObject({ imported: 1, codedByRules: 1 });
});

it("a payment already typed answers one bank line, not the next month's too", async () => {
  l = await lab("S1");
  await l.w.ok("POST", `${l.w.base}/movements`, { accountId: l.books.bankAccountId, date: "2026-03-30", narrative: "Rent typed", headingId: l.books.headings["Premises"], amount: "-500.00" });
  const march = [{ date: "2026-03-31", narrative: "RENT MARCH", amountPence: -50_000 }];
  expect((await statement(l, "2026-03-01", "2026-03-31", march)).body).toMatchObject({ imported: 0, counts: { alreadyRecorded: 1 } });
  const april = await statement(l, "2026-04-01", "2026-04-30", [{ date: "2026-04-03", narrative: "RENT APRIL", amountPence: -50_000 }], { balances: false });
  expect(april.body).toMatchObject({ imported: 1, counts: { alreadyRecorded: 0 } });
  // March again, in a file that also covers April: nothing goes in twice.
  const both = await statement(l, "2026-03-01", "2026-04-30", [...march, { date: "2026-04-03", narrative: "RENT APRIL", amountPence: -50_000 }], { balances: false });
  expect(both.body).toMatchObject({ imported: 0, counts: { alreadyRecorded: 1 } });
  expect(await movements(l)).toHaveLength(2);
  expect((await balances(l))[l.bankKey]).toBe(-100_000);
});

interface HeadingRow { id: string; displayName: string; position: number; blockedReason: string | null }
const headingRows = (of: Lab) => of.w.ok<HeadingRow[]>("GET", `${of.w.base}/headings`);
async function newWorkbook(of: Lab, headings: typeof SYNTHETIC_HEADINGS, renames?: Record<string, number | null>) {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(await buildSyntheticTemplate({ headings }))], "accounts2.xlsx", { type: XLSX }));
  if (renames) form.set("renames", JSON.stringify(renames));
  return of.w.call<{ inserted: number; updated: number; missing: number; renamed?: { lost: Array<{ headingId: string; name: string; proposed: number | null }>; names: Array<{ position: number; name: string }> } }>("POST", `${of.w.base}/template`, undefined, { raw: form });
}
const spend = (of: Lab, narrative: string, headingId: string) => of.w.ok("POST", `${of.w.base}/movements`, { accountId: of.books.cashAccountId, date: "2026-03-30", narrative, headingId, amount: "-100.00" });

it("a new workbook with a column more leaves every category where it was", async () => {
  l = await lab("S1");
  await spend(l, "Phone bill", l.books.headings["Phone"]);
  const at = SYNTHETIC_HEADINGS.findIndex((heading) => heading.value === "Premises");
  const wider = [...SYNTHETIC_HEADINGS.slice(0, at), { value: "Training", group: "expenses" as const }, ...SYNTHETIC_HEADINGS.slice(at)];
  const imported = await newWorkbook(l, wider);
  expect(imported.status).toBe(200);
  expect(imported.body).toMatchObject({ inserted: 1, updated: 0, missing: 0 });
  const after = await headingRows(l);
  expect(after.find((heading) => heading.displayName === "Phone")?.id).toBe(l.books.headings["Phone"]);
  expect((await movementCalled(l, "Phone bill")).headingId).toBe(l.books.headings["Phone"]);
  await spend(l, "Phone bill 2", after.find((heading) => heading.displayName === "Phone")!.id);
  expect((await balances(l))["expense.office"]).toBe(20_000);
});

it("a category in use that changes its name in the workbook is asked about once", async () => {
  l = await lab("S1");
  await spend(l, "Phone bill", l.books.headings["Phone"]);
  const at = SYNTHETIC_HEADINGS.findIndex((heading) => heading.value === "Premises");
  const renamed = [...SYNTHETIC_HEADINGS.slice(0, at), { value: "Training", group: "expenses" as const }, ...SYNTHETIC_HEADINGS.slice(at).map((heading) => (heading.value === "Phone" ? { ...heading, value: "Phone and internet" } : heading))];
  const before = await headingRows(l);
  const asked = await newWorkbook(l, renamed);
  expect(asked.body.renamed).toMatchObject({ lost: [{ headingId: l.books.headings["Phone"], name: "Phone" }] });
  expect(asked.body.renamed!.names.map((name) => name.name)).toEqual(["Training", "Phone and internet"]);
  const proposed = asked.body.renamed!.lost[0].proposed;
  expect(asked.body.renamed!.names.find((name) => name.position === proposed)?.name).toBe("Phone and internet");
  expect(await headingRows(l)).toEqual(before); // nothing changed until somebody answers

  expect((await newWorkbook(l, renamed, { [l.books.headings["Phone"]]: proposed })).body).toMatchObject({ inserted: 1, updated: 1 });
  expect((await headingRows(l)).find((heading) => heading.id === l!.books.headings["Phone"])?.displayName).toBe("Phone and internet");
  expect((await newWorkbook(l, renamed)).body).toMatchObject({ inserted: 0, updated: 0 }); // the same workbook again asks nothing
  // «It is not there any more» leaves what was entered under the old name, and asks nothing the next time.
  expect((await newWorkbook(l, SYNTHETIC_HEADINGS, { [l.books.headings["Phone"]]: null })).body).toMatchObject({ inserted: 1, missing: 2 });
  expect((await headingRows(l)).find((heading) => heading.id === l!.books.headings["Phone"])).toMatchObject({ displayName: "Phone and internet", blockedReason: "missing_from_template" });
  expect((await newWorkbook(l, SYNTHETIC_HEADINGS)).body).toMatchObject({ inserted: 0 });
  expect((await balances(l))["expense.office"]).toBe(10_000);
});
