/** What used to leave a wrong, lost or double entry in the books without a word, one test each (critique of 24-12-2026). */
import { afterEach, expect, it, vi } from "vitest";
import { buildSyntheticTemplate, SYNTHETIC_HEADINGS } from "../fixtures/workbook/synthetic-template";
import { XLSX } from "./books";
import { pinDate } from "./harness";
import { balances, bill, closeLab, GST_ALL_YEAR, lab, movementCalled, movements, plainLab, purchase, review, statement, type Lab } from "./guard-lab";
import { approvePack, buildGstPack, csvOf, enterPurchase, issueSale } from "./s2-flows";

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

it.each([["as it was typed", false], ["put right in between", true]])("a payment already typed answers one bank line, not the next month's too: %s", async (_, changed) => {
  l = await lab("S1");
  const { id } = await l.w.ok<{ id: string }>("POST", `${l.w.base}/movements`, { accountId: l.books.bankAccountId, date: "2026-03-30", narrative: "Rent typed", headingId: l.books.headings["Premises"], amount: "-500.00" });
  const march = [{ date: "2026-03-31", narrative: "RENT MARCH", amountPence: -50_000 }];
  expect((await statement(l, "2026-03-01", "2026-03-31", march)).body).toMatchObject({ imported: 0, counts: { alreadyRecorded: 1 } });
  if (changed) await l.w.ok("PATCH", `${l.w.base}/movements/${id}`, { headingId: l.books.headings["Phone"], date: "2026-03-29" });
  const april = await statement(l, "2026-04-01", "2026-04-30", [{ date: "2026-04-03", narrative: "RENT APRIL", amountPence: -50_000 }], { balances: false });
  expect(april.body).toMatchObject({ imported: 1, counts: { alreadyRecorded: 0 } });
  // March again, in a file that also covers April: nothing goes in twice.
  const both = await statement(l, "2026-03-01", "2026-04-30", [...march, { date: "2026-04-03", narrative: "RENT APRIL", amountPence: -50_000 }], { balances: false });
  expect(both.body).toMatchObject({ imported: 0, counts: { alreadyRecorded: 1 } });
  expect(await movements(l)).toHaveLength(2);
  expect((await balances(l))[l.bankKey]).toBe(-100_000);
});

it("an invoice of two categories, paid when it was approved, answers its bank line whole, and only that one", async () => {
  l = await lab("S1");
  const split = { ...bill("SPLIT", "2026-03-20", 0), codings: [{ heading: "Phone", grossPence: 6_000, treatment: "zero_rated" as const }, { heading: "Stock bought", grossPence: 4_000, treatment: "zero_rated" as const }] };
  await purchase(l, split, { status: "paid", accountId: l.books.bankAccountId, paidOn: "2026-03-20", amountDebited: "100.00" });
  expect(await movements(l)).toHaveLength(2);
  // Another shop charged as much as one of its parts in the same days.
  const file = [{ date: "2026-03-20", narrative: "PHONE SHOP", amountPence: -6_000 }, { date: "2026-03-21", narrative: "SUPPLIER SPLIT", amountPence: -10_000 }];
  expect((await statement(l, "2026-03-20", "2026-03-21", file, { balances: false })).body).toMatchObject({ imported: 1, counts: { alreadyRecorded: 1 } });
  expect((await balances(l))[l.bankKey]).toBe(-16_000);
  // The next payment of that amount is another one, and the same lines again are not.
  const later = [{ date: "2026-03-24", narrative: "SUPPLIER AGAIN", amountPence: -10_000 }];
  expect((await statement(l, "2026-03-24", "2026-03-24", later, { balances: false })).body).toMatchObject({ imported: 1, counts: { alreadyRecorded: 0 } });
  expect((await statement(l, "2026-03-20", "2026-03-24", [...file, ...later], { balances: false })).body).toMatchObject({ imported: 0, counts: { alreadyRecorded: 1 } });
  expect((await balances(l))[l.bankKey]).toBe(-26_000);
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

it("the GST paid to Revenue Jersey and a loan received have their own place", async () => {
  l = await plainLab(GST_ALL_YEAR);
  await issueSale(l.w, { key: "S", customer: "Cafe", date: "2026-02-21", lines: [{ description: "Work", netPence: 2_000_000, treatment: "standard" }] });
  await statement(l, "2026-04-01", "2026-04-30", [
    { date: "2026-04-20", narrative: "REVENUE JERSEY GST", amountPence: -100_000 },
    { date: "2026-04-21", narrative: "HARBOUR LENDER LOAN", amountPence: 1_000_000 },
    { date: "2026-04-22", narrative: "HARBOUR LENDER 2", amountPence: 50_000 },
  ]);
  const queue = await review(l);
  const of = (narrative: string) => queue.lines.find((line) => line.narrative === narrative)!.movementId;
  expect(queue.gst).toBe(true);
  expect(queue.proposals[of("REVENUE JERSEY GST")]).toMatchObject({ choice: { kind: "gst" }, sure: true });
  expect(queue.proposals[of("HARBOUR LENDER LOAN")]).toMatchObject({ choice: { kind: "loan_in", loanId: null, lender: "HARBOUR LENDER LOAN" } });
  for (const narrative of ["REVENUE JERSEY GST", "HARBOUR LENDER LOAN"]) await l.w.ok("POST", `${l.w.base}/review/${of(narrative)}`, { choice: queue.proposals[of(narrative)].choice, proposal: "accepted" });
  const loan = await l.w.ok<{ id: string }>("POST", `${l.w.base}/bank/loans`, { lender: "Second lender", principalPence: 50_000, drawnOn: "2026-04-20" });
  const second = await review(l);
  expect(second.proposals[of("HARBOUR LENDER 2")]).toMatchObject({ choice: { kind: "loan_in", loanId: loan.id }, label: "Second lender" });
  await l.w.ok("POST", `${l.w.base}/review/${of("HARBOUR LENDER 2")}`, { choice: { kind: "loan_in", loanId: loan.id } });

  const books = await balances(l);
  expect(books["gst_control"] ?? 0).toBe(0);
  expect(books["loans"]).toBe(-1_050_000);
  expect(books["income.sales"]).toBe(-2_000_000);
  expect(books[l.bankKey]).toBe(950_000);
  expect((await review(l)).total).toBe(0);
  const gst = await l.w.ok<{ return: { boxes: number[] } }>("GET", `${l.w.base}/gst/returns?from=2026-04-01&to=2026-06-30`);
  expect(gst.return.boxes.every((box) => box === 0)).toBe(true);
  expect((await l.w.ok<Array<{ lender: string; principalPence: number; outstandingPence: number }>>("GET", `${l.w.base}/bank/loans`)).map((row) => [row.lender, row.outstandingPence]).sort()).toEqual([["HARBOUR LENDER LOAN", 1_000_000], ["Second lender", 50_000]]);
});

it("a rule that filed the GST as a cost leaves the next GST payment for the person, and a business not registered is offered none", async () => {
  l = await plainLab(GST_ALL_YEAR);
  await l.w.ok("POST", `${l.w.base}/bank/rules`, { descriptionContains: "REVENUE JERSEY", headingId: l.books.headings["Other allowable expenses"] });
  expect((await statement(l, "2026-07-01", "2026-07-31", [{ date: "2026-07-20", narrative: "REVENUE JERSEY GST", amountPence: -5_000 }])).body.codedByRules).toBe(0);
  await closeLab(l);
  l = await plainLab();
  await statement(l, "2026-07-01", "2026-07-31", [{ date: "2026-07-20", narrative: "REVENUE JERSEY GST", amountPence: -5_000 }]);
  const queue = await review(l);
  expect(queue.gst).toBe(false);
  expect(queue.proposals[queue.lines[0].movementId]).toBeUndefined();
  expect((await l.w.call("POST", `${l.w.base}/review/${queue.lines[0].movementId}`, { choice: { kind: "gst" } })).status).toBe(400);
});

interface GstView { return: { boxes: number[]; warnings: string[] }; filedChange: { period: { from: string; to: string }; corrections: Array<{ box: number; gstEffectPence: number }>; gstEffectPence: number } | null }
const gstView = (of: Lab, from: string, to: string) => of.w.ok<GstView>("GET", `${of.w.base}/gst/returns?from=${from}&to=${to}`);
const alerts = async (of: Lab, kind: string) => (await of.w.ok<{ items: Array<{ kind: string; href: string; es: { title: string; why: string } }> }>("GET", `${of.w.base}/inbox`)).items.filter((item) => item.kind === kind);

it("a GST return already filed says when the books change, and carries the difference once", async () => {
  l = await lab("S2");
  const sale = (key: string, netPence: number) => issueSale(l!.w, { key, customer: "Cafe", date: "2026-09-10", lines: [{ description: "Work", netPence, treatment: "standard" }] });
  await sale("BEFORE", 100_000);
  const { pack } = await buildGstPack(l.w, "2026-Q3");
  expect((await approvePack(l.w, pack.id)).status).toBe(200);
  await l.w.ok("POST", `${l.w.base}/filings/packs/${pack.id}/filed`, { filedOn: "2026-10-20", reference: "Q3" });
  expect(await alerts(l, "gst_filed_changed")).toEqual([]);

  pinDate("2026-12-21T10:00:00Z");
  await sale("LATE", 200_000);
  await purchase(l, bill("LATEBUY", "2026-09-12", 21_000, { treatment: "standard" }), { status: "unpaid" }, 1_000);
  const [alert] = await alerts(l, "gst_filed_changed");
  expect(alert).toMatchObject({ href: `/business/${l.w.businessId}/gst?from=2026-07-01&to=2026-09-30`, es: { why: expect.stringContaining("£90.00 más de GST") } });
  const { filedChange } = await gstView(l, "2026-07-01", "2026-09-30");
  expect(filedChange).toMatchObject({ gstEffectPence: 9_000, corrections: [{ box: 6, gstEffectPence: 10_000 }, { box: 7, gstEffectPence: -1_000 }] });

  const owed = (await balances(l))["gst_control"];
  for (const { box, gstEffectPence } of filedChange!.corrections) {
    await l.w.ok("POST", `${l.w.base}/gst/corrections`, { originalFrom: "2026-07-01", originalTo: "2026-09-30", description: "Added after filing", gstEffectPence, box, date: "2026-12-21", counterAccount: "gst_control" });
  }
  const now = await gstView(l, "2026-10-01", "2026-12-31");
  expect(now.return.boxes.slice(5)).toEqual([10_000, 1_000, 9_000]);
  expect(now.return.warnings.some((warning) => warning.includes("not marked"))).toBe(false);
  expect((await balances(l))["gst_control"]).toBe(owed); // the books had it already
  expect(await alerts(l, "gst_filed_changed")).toEqual([]);
  expect((await gstView(l, "2026-07-01", "2026-09-30")).filedChange).toBeNull();
});

it("a day's takings cut half-way are finished when they are sent again", async () => {
  l = await lab("S1");
  const send = (clientKey: string, previousKeys?: string[]) => l!.w.call("POST", `${l!.w.base}/sales/takings`, { date: "2026-03-10", cashAccountId: l!.books.cashAccountId, headingId: l!.books.headings["Sales"], clientKey, ...(previousKeys ? { previousKeys } : {}), rows: [{ method: "cash", grossPence: 12_000 }] });
  const cut = () => vi.spyOn(l!.w.persistence.bankRepository, "saveAllocation").mockRejectedValueOnce(new Error("cut"));
  let spy = cut();
  expect((await send("guard-takings-0001")).status).toBeGreaterThanOrEqual(500);
  spy.mockRestore();
  expect((await send("guard-takings-0001")).status).toBeLessThan(300);
  expect(await balances(l)).toEqual({ [l.cashKey]: 12_000, "income.sales": -12_000 });
  // Sent again under another key: it says it was saved, and that one is finished too.
  spy = cut();
  await send("guard-takings-0002");
  spy.mockRestore();
  expect((await send("guard-takings-0003", ["guard-takings-0002"])).status).toBe(409);
  expect(await balances(l)).toEqual({ [l.cashKey]: 24_000, "income.sales": -24_000 });
});

it("the cash of a day's takings is not changed from the movements, only taken out to cancel them", async () => {
  l = await lab("S2");
  const [taking] = await l.w.ok<Array<{ id: string; movementId: string }>>("POST", `${l.w.base}/sales/takings`, { date: "2026-08-10", cashAccountId: l.books.cashAccountId, headingId: l.books.headings.Sales, rows: [{ method: "cash", grossPence: 12_600 }] });
  const before = await balances(l);
  expect(before).toEqual({ [l.cashKey]: 12_600, "income.sales": -12_000, gst_control: -600 });
  for (const changes of [{ amount: "105.00" }, { headingId: l.books.headings["Sundry income"] }]) {
    expect(await l.w.call("PATCH", `${l.w.base}/movements/${taking.movementId}`, changes)).toMatchObject({ status: 409, body: { error: { code: "MOVEMENT_FROM_TAKINGS" } } });
  }
  expect(await balances(l)).toEqual(before);
  await l.w.ok("DELETE", `${l.w.base}/movements/${taking.movementId}`);
  await l.w.ok("POST", `${l.w.base}/sales/takings/${taking.id}/void`, {});
  expect(await balances(l)).toEqual({});
});

it("a line is the owner's own money or the payment of an invoice, whoever says it first", async () => {
  l = await lab("S1");
  const of = l;
  const invoiceId = await purchase(l, bill("OWN", "2026-03-20", 10_000));
  await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-25", narrative: "PAYS", amountPence: -10_000 }]);
  const { id } = await movementCalled(l, "PAYS");
  const owner = () => of.w.call("PATCH", `${of.w.base}/bank/movements/${id}/kind`, { kind: "owner_out" });
  const pays = (amountPence = 10_000) => of.w.call("POST", `${of.w.base}/bank/allocations`, { movementId: id, parts: [{ source: "purchase_invoice", itemId: invoiceId, amountPence }] });
  expect([(await owner()).status, (await pays()).status]).toEqual([200, 400]);
  expect(await balances(l)).toEqual({ [l.bankKey]: -10_000, "cos.purchases": 10_000, trade_creditors: -10_000, owner_drawings: 10_000 });
  await l.w.ok("PATCH", `${l.w.base}/bank/movements/${id}/kind`, { kind: "ordinary" });
  // At once, only one of them is told that it was done.
  expect((await Promise.all([pays(), owner()])).filter((answer) => answer.status === 200)).toHaveLength(1);
  const owed = (await l.w.ok<Array<{ outstandingPence: number }>>("GET", `${l.w.base}/bank/open-items`)).reduce((sum, item) => sum + item.outstandingPence, 0);
  expect((await balances(l)).trade_creditors ?? 0).toBe(owed);
});

it("a line that pays an invoice is not taken from it to repay a loan", async () => {
  l = await lab("S1");
  const invoiceId = await purchase(l, bill("LOAN", "2026-03-20", 10_000));
  const loan = await l.w.ok<{ id: string }>("POST", `${l.w.base}/bank/loans`, { lender: "Island Credit", principalPence: 50_000, drawnOn: "2026-01-02" });
  await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-25", narrative: "PAYS", amountPence: -10_000 }]);
  const movementId = (await movementCalled(l, "PAYS")).id;
  const repay = (capitalPence: number) => l!.w.call("POST", `${l!.w.base}/bank/loans/repayments`, { movementId, loanId: loan.id, capitalPence, interestPence: 10_000 - capitalPence });
  const paid = (amountPence: number) => l!.w.ok("POST", `${l!.w.base}/bank/allocations`, { movementId, parts: [{ source: "purchase_invoice", itemId: invoiceId, amountPence }] });
  await paid(10_000);
  expect(await repay(10_000)).toMatchObject({ status: 409, body: { error: { code: "MOVEMENT_ALLOCATED" } } });
  expect(await balances(l)).toEqual({ [l.bankKey]: -10_000, "cos.purchases": 10_000 });
  // Let go of, it can be; and its split can be put right.
  await paid(0);
  for (const capital of [10_000, 8_000]) expect((await repay(capital)).status).toBe(200);
  expect(await balances(l)).toMatchObject({ loans: 8_000, trade_creditors: -10_000 });
});

it("the unpaid lists of the close tie with pay, its taxes and a loan still owed, and not when an invoice is missing", async () => {
  l = await lab("E");
  const { id: employeeId } = await l.w.ok<{ id: string }>("POST", `${l.w.base}/payroll/employees`, { fullName: "Alex Invented", payBasis: "salary", monthlySalary: "1900.00" });
  const run = await l.w.ok<{ id: string }>("POST", `${l.w.base}/payroll/runs`, { period: "2026-12", runDate: "2026-12-15", lines: [{ employeeId }] });
  await l.w.ok("POST", `${l.w.base}/payroll/runs/${run.id}/post`, {});
  await l.w.ok("POST", `${l.w.base}/bank/loans`, { lender: "Island Credit", principalPence: 50_000, drawnOn: "2026-06-01" });
  const invoiceId = await purchase(l, bill("DUE", "2026-12-10", 9_000));
  // What a supplier gives back is in the same account of the books and in the other list.
  const note = await enterPurchase(l.w, l.books, bill("BACK", "2026-12-11", 2_000), 0);
  await l.w.ok("PATCH", `/api/invoices/${note.invoiceId}/review`, { kind: "credit_note" });
  await l.w.ok("PATCH", `/api/invoices/${note.invoiceId}/review`, { action: "approve", payment: { status: "unpaid" } });
  const path = `${l.w.base}/year-end/${l.books.yearId}`;
  const close = async () => {
    const { checks, unpaid } = await l!.w.ok<{ checks: Array<{ key: string; status: string; detail: string }>; unpaid: { creditors: { totalPence: number; listedPence: number; ledgerPence: number; ties: boolean } } }>("GET", path);
    return { check: checks.find((check) => check.key === "unpaid_lists_confirmed")!, owed: unpaid.creditors };
  };
  await l.w.ok("POST", path, { action: "confirm_unpaid" });
  const { check, owed } = await close();
  expect(owed).toMatchObject({ listedPence: 7_000, ledgerPence: 7_000, ties: true });
  expect(owed.totalPence).toBeGreaterThan(59_000);
  expect(check.status).toBe("done");
  // Its entry taken out of the books: the list has an invoice that they do not.
  await l.w.persistence.ledgerStore.voidSource(l.w.businessId, "purchase_invoice", invoiceId, "2026-12-10");
  const missing = await close();
  expect(missing.check).toMatchObject({ status: "open", detail: expect.stringContaining("suppliers £70.00 listed against £-20.00") });
});

it("saying late that the business is registered points at what has no GST", async () => {
  l = await lab("S1");
  await issueSale(l.w, { key: "S", customer: "Cafe", date: "2026-08-21", lines: [{ description: "Work", netPence: 100_000, treatment: "standard" }] });
  await issueSale(l.w, { key: "OLD", customer: "Cafe", date: "2026-06-21", lines: [{ description: "Work", netPence: 100_000, treatment: "standard" }] });
  await purchase(l, bill("P", "2026-08-20", 21_000, { treatment: "standard" }));
  await l.w.ok("PUT", `${l.w.base}/profile`, { answers: GST_ALL_YEAR.map((answer) => ({ ...answer, effectiveFrom: "2026-07-01" })), identifiers: { gstNumber: "G-GST-3", tin: "G-TIN-3" } });
  const [alert] = await alerts(l, "gst_entries_without");
  expect(alert).toMatchObject({ href: `/business/${l.w.businessId}/gst?from=2026-07-01&to=2026-09-30`, es: { title: "1 venta y 1 compra o gasto no llevan GST" } });
  const q3 = await l.w.ok<{ withoutGst: Array<{ side: string; date: string }> }>("GET", `${l.w.base}/gst/returns?from=2026-07-01&to=2026-09-30`);
  expect(q3.withoutGst.map((entry) => [entry.side, entry.date])).toEqual([["purchase", "2026-08-20"], ["sale", "2026-08-21"]]);
  // What is entered from now on carries its GST and is not in the list.
  await issueSale(l.w, { key: "NEW", customer: "Cafe", date: "2026-08-22", lines: [{ description: "Work", netPence: 100_000, treatment: "standard" }] });
  expect((await alerts(l, "gst_entries_without"))[0].es.title).toBe("1 venta y 1 compra o gasto no llevan GST");
  // Nor is a sale entered afterwards that has none on purpose: its tax point is before the registration.
  pinDate("2026-12-21T10:00:00Z");
  await l.w.ok("POST", `${l.w.base}/sales/invoices`, { customerName: "Cafe", issueDate: "2026-07-05", taxPointDate: "2026-06-28", lines: [{ description: "Work", netPence: 100_000, gstTreatment: "standard" }] });
  expect((await alerts(l, "gst_entries_without"))[0].es.title).toBe("1 venta y 1 compra o gasto no llevan GST");
});

it("changing a no to registered, from the same day, points at everything entered in between", async () => {
  l = await plainLab([{ key: "gst_registered", value: "false", effectiveFrom: "2026-01-01" }], "2026-03-10T10:00:00Z");
  pinDate("2026-12-20T10:00:00Z");
  for (const [key, date] of [["FEB", "2026-02-20"], ["AUG", "2026-08-21"]]) await issueSale(l.w, { key, customer: "Cafe", date, lines: [{ description: "Work", netPence: 100_000, treatment: "standard" }] });
  pinDate("2026-12-21T10:00:00Z");
  await l.w.ok("PUT", `${l.w.base}/profile`, { answers: GST_ALL_YEAR, identifiers: { gstNumber: "G-GST-4", tin: "G-TIN-4" } });
  expect((await alerts(l, "gst_entries_without"))[0]?.es.title).toBe("2 ventas no llevan GST");
});

it("takings and payroll tax already matched to the bank are not cancelled under the match, and pay is let go with its run", async () => {
  l = await lab("E");
  const [taking] = await l.w.ok<Array<{ id: string }>>("POST", `${l.w.base}/sales/takings`, { date: "2026-03-10", rows: [{ method: "transfer", grossPence: 12_000 }] });
  const employee = await l.w.ok<{ id: string }>("POST", `${l.w.base}/payroll/employees`, { fullName: "Alex Invented", payBasis: "salary", monthlySalary: "1900.00" });
  const run = await l.w.ok<{ id: string; netPence: number; itisPence: number }>("POST", `${l.w.base}/payroll/runs`, { period: "2026-03", runDate: "2026-03-31", lines: [{ employeeId: employee.id }] });
  await l.w.ok("POST", `${l.w.base}/payroll/runs/${run.id}/post`, {});
  await statement(l, "2026-03-01", "2026-04-30", [{ date: "2026-03-11", narrative: "SHOP DAY", amountPence: 12_000 }, { date: "2026-03-31", narrative: "ALEX PAY", amountPence: -run.netPence }, { date: "2026-04-10", narrative: "TAX PAY", amountPence: -run.itisPence }]);
  const match = async (narrative: string, source: string, itemId: string, amountPence: number) => l!.w.ok("POST", `${l!.w.base}/bank/allocations`, { movementId: (await movementCalled(l!, narrative)).id, parts: [{ source, itemId, amountPence }] });
  await match("SHOP DAY", "takings", taking.id, 12_000);
  await match("TAX PAY", "itis_payment", "2026-03", run.itisPence);
  const before = await balances(l);
  const refused = async (path: string) => { const answer = await l!.w.call<{ error: { code: string } }>("POST", `${l!.w.base}/${path}/void`, {}); return [answer.status, answer.body.error?.code]; };
  expect(await refused(`sales/takings/${taking.id}`)).toEqual([409, "INVOICE_HAS_RECEIPTS"]);
  expect(await refused(`payroll/runs/${run.id}`)).toEqual([409, "PAY_RUN_HAS_PAYMENTS"]);
  expect(await balances(l)).toEqual(before);
  await match("ALEX PAY", "net_pay", run.id, run.netPence);
  await match("TAX PAY", "itis_payment", "2026-03", 0);
  expect((await l.w.call("POST", `${l.w.base}/payroll/runs/${run.id}/void`, {})).status).toBe(200);
  // What paid them waits for an answer again: nobody is left owing it.
  expect((await review(l)).lines.map((line) => line.movementId)).toContain((await movementCalled(l, "ALEX PAY")).id);
  expect((await balances(l)).wages_payable ?? 0).toBe(0);
});

it("a payment waits whole when its category was only for what a cancelled pay run left of it", async () => {
  l = await lab("E");
  await l.w.ok("POST", `${l.w.base}/payroll/employees`, { fullName: "Alex Invented", payBasis: "salary", monthlySalary: "1900.00" });
  const run = await l.w.ok<{ id: string }>("POST", `${l.w.base}/payroll/imports`, { period: "2026-03", runDate: "2026-03-31", csv: "employee,gross,itis,primary,secondary,net\nAlex Invented,1000.00,100.00,50.00,60.00,850.00\n" });
  await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-31", narrative: "ALEX PAY", amountPence: -90_000 }]);
  const { id } = await movementCalled(l, "ALEX PAY");
  await l.w.ok("POST", `${l.w.base}/bank/allocations`, { movementId: id, parts: [{ source: "net_pay", itemId: run.id, amountPence: 85_000 }] });
  await l.w.ok("POST", `${l.w.base}/review/${id}`, { choice: { kind: "category", headingId: l.books.headings["Phone"] }, keepRule: false });
  await l.w.ok("POST", `${l.w.base}/payroll/runs/${run.id}/void`, {});
  expect((await review(l)).lines.map((line) => line.movementId)).toContain(id);
  expect((await balances(l))["expense.office"] ?? 0).toBe(0);
});

it("a payroll summary imported again, corrected, takes the place of the first one", async () => {
  l = await lab("E");
  for (const fullName of ["Alex Invented", "Sam Invented"]) await l.w.ok("POST", `${l.w.base}/payroll/employees`, { fullName, payBasis: "salary", monthlySalary: "1900.00" });
  const csv = (gross: string, net: string, name = "Alex Invented") => `employee,gross,itis,primary,secondary,net\n${name},${gross},100.00,50.00,60.00,${net}\n`;
  interface Answer { id?: string; status?: string; already?: { runs: Array<{ id: string; runDate: string; netPence: number }>; all: boolean } }
  const send = (text: string, over: { runDate?: string; replaces?: string | null } = {}) => l!.w.ok<Answer>("POST", `${l!.w.base}/payroll/imports`, { period: "2026-03", runDate: "2026-03-31", csv: text, ...over });
  const wages = async () => (await balances(l!))["expense.wages"];
  const first = await send(csv("1000.00", "850.00"));
  await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-31", narrative: "ALEX PAY", amountPence: -85_000 }]);
  await l.w.ok("POST", `${l.w.base}/bank/allocations`, { movementId: (await movementCalled(l, "ALEX PAY")).id, parts: [{ source: "net_pay", itemId: first.id, amountPence: 85_000 }] });

  expect(await send(csv("1100.00", "950.00"))).toEqual({ already: { runs: [{ id: first.id, runDate: "2026-03-31", netPence: 85_000 }], all: true } });
  expect(await wages()).toBe(100_000);
  // One tap: it takes the place of the first, and what the bank paid stays matched to it.
  expect((await send(csv("1100.00", "950.00"), { replaces: first.id })).id).toBe(first.id);
  expect(await wages()).toBe(110_000);
  expect((await l.w.ok<Array<{ source: string; outstandingPence: number }>>("GET", `${l.w.base}/bank/open-items`)).find((item) => item.source === "net_pay")?.outstandingPence).toBe(-10_000);
  expect((await send(csv("1100.00", "950.00"))).id).toBe(first.id); // the same file again
  expect((await send(csv("200.00", "50.00"), { replaces: null })).status).toBe("posted"); // or it is another pay
  expect(await wages()).toBe(130_000);
  expect((await send(csv("300.00", "150.00", "Sam Invented"))).status).toBe("posted"); // somebody else: nothing to ask
  expect(await wages()).toBe(160_000);
});

it("a payroll summary of a month whose pay was worked out in the app is asked about, and takes its place or is another pay", async () => {
  l = await lab("E");
  const run = await postedRun(l, ["500.00"]);
  const send = (over: { replaces?: string | null } = {}) => l!.w.ok<{ id?: string; status?: string; source?: string; already?: object }>("POST", `${l!.w.base}/payroll/imports`, { period: "2026-03", runDate: "2026-03-31", csv: `employee,gross,itis,primary,secondary,net\n${run.lines[0].employeeId},600.00,100.00,50.00,60.00,450.00\n`, ...over });
  await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-20", narrative: "WAGES P ONE", amountPence: -run.netPence }]);
  await l.w.ok("POST", `${l.w.base}/bank/allocations`, { movementId: (await movementCalled(l, "WAGES P ONE")).id, parts: [{ source: "net_pay", itemId: run.id, amountPence: run.netPence }] });
  const before = await balances(l);
  expect(await send()).toEqual({ already: { runs: [{ id: run.id, runDate: "2026-03-20", netPence: run.netPence }], all: true } });
  expect(await balances(l)).toEqual(before);
  expect(await send({ replaces: run.id })).toMatchObject({ id: run.id, status: "posted", source: "imported" });
  expect((await balances(l))["expense.wages"]).toBe(60_000);
  // A run only worked out, not in the books, is not counted twice: nothing to ask.
  await l.w.ok("POST", `${l.w.base}/payroll/runs`, { period: "2026-04", runDate: "2026-04-20", lines: [{ employeeId: run.lines[0].employeeId }] });
  const april = { period: "2026-04", runDate: "2026-04-30", csv: `employee,gross,itis,primary,secondary,net\n${run.lines[0].employeeId},700.00,100.00,50.00,60.00,550.00\n` };
  expect(await l.w.ok("POST", `${l.w.base}/payroll/imports`, april)).toMatchObject({ status: "posted" });
  expect((await balances(l))["expense.wages"]).toBe(130_000);
});

/** Two runs of £500 to one person in March, each paid by the bank, and the summary of another payroll for that month. */
async function twoHalves(of: Lab) {
  const first = await postedRun(of, ["500.00"]);
  const employeeId = first.lines[0].employeeId;
  const second = await of.w.ok<typeof first>("POST", `${of.w.base}/payroll/runs`, { period: "2026-03", runDate: "2026-03-27", lines: [{ employeeId }] });
  await of.w.ok("POST", `${of.w.base}/payroll/runs/${second.id}/post`, { replaces: null });
  const sum = (key: "netPence" | "itisPence" | "primaryPence" | "secondaryPence") => first[key] + second[key];
  await statement(of, "2026-03-01", "2026-04-30", [{ date: "2026-03-20", narrative: "PAY ONE", amountPence: -first.netPence }, { date: "2026-03-27", narrative: "PAY TWO", amountPence: -second.netPence }, { date: "2026-04-10", narrative: "TAX PAY", amountPence: -sum("itisPence") }]);
  for (const [narrative, source, itemId, amountPence] of [["PAY ONE", "net_pay", first.id, first.netPence], ["PAY TWO", "net_pay", second.id, second.netPence], ["TAX PAY", "itis_payment", "2026-03", sum("itisPence")]] as const)
    await of.w.ok("POST", `${of.w.base}/bank/allocations`, { movementId: (await movementCalled(of, narrative)).id, parts: [{ source, itemId, amountPence }] });
  const body = (gross: number, itis = sum("itisPence"), over: object = {}) => ({ period: "2026-03", runDate: "2026-03-31", csv: `employee,gross,itis,primary,secondary,net\n${employeeId},${[gross, itis, sum("primaryPence"), sum("secondaryPence"), gross - itis - sum("primaryPence")].map((pence) => (pence / 100).toFixed(2)).join(",")}\n`, ...over });
  const send = (...given: Parameters<typeof body>) => of.w.call<{ id?: string; status?: string; already?: { runs: Array<{ id: string }>; all: boolean }; error?: { code: string } }>("POST", `${of.w.base}/payroll/imports`, body(...given));
  const live = async () => (await of.w.ok<{ runs: Array<{ id: string; status: string }> }>("GET", `${of.w.base}/payroll/runs`)).runs.filter((run) => run.status !== "void").map((run) => run.id);
  return { first, second, send, live, itis: sum("itisPence") };
}

it("a summary of the whole month takes the place of its two runs at once, with what paid them", async () => {
  l = await lab("E");
  const { first, second, send, live, itis } = await twoHalves(l);
  const before = await balances(l);
  expect(before["expense.wages"]).toBe(100_000);
  expect((await send(100_000)).body).toEqual({ already: { runs: [{ id: first.id, runDate: "2026-03-20", netPence: first.netPence }, { id: second.id, runDate: "2026-03-27", netPence: second.netPence }], all: true } });
  expect(await balances(l)).toEqual(before);
  // The tax was paid already: a summary that owes less of it would leave that payment owed to nobody.
  expect(await send(100_000, itis - 1_000, { replaces: [first.id, second.id] })).toMatchObject({ status: 409, body: { error: { code: "PAY_RUN_HAS_PAYMENTS" } } });
  expect(await balances(l)).toEqual(before);
  expect((await send(100_000, itis, { replaces: [first.id, second.id] })).body).toMatchObject({ id: first.id, status: "posted" });
  // The same figures, paid by the same lines: nothing is owed and nothing waits.
  expect(await balances(l)).toEqual(before);
  expect(await live()).toEqual([first.id]);
  expect((await review(l)).total).toBe(0);
  expect((await l.w.ok<Array<{ source: string }>>("GET", `${l.w.base}/bank/open-items`)).filter((item) => ["net_pay", "itis_payment"].includes(item.source))).toEqual([]);
  // Sent again, also with its answer, it is that run.
  for (const over of [{}, { replaces: [first.id, second.id] }]) expect((await send(100_000, itis, over)).body).toMatchObject({ id: first.id });
  expect(await balances(l)).toEqual(before);
});

it("a summary that may be of one run of the month or of all of them is said by the owner, and never doubles in silence", async () => {
  l = await lab("E");
  const { first, second, send, live, itis } = await twoHalves(l);
  expect((await send(60_000)).body.already).toMatchObject({ runs: [{ id: first.id }, { id: second.id }], all: false });
  expect((await send(60_000, itis, { replaces: second.id })).body).toMatchObject({ id: second.id, status: "posted" });
  expect((await balances(l))["expense.wages"]).toBe(110_000);
  // The same file again: the run beside it is asked about, and answered it goes into this one with its payment.
  expect((await send(60_000)).body.already).toMatchObject({ runs: [{ id: first.id }] });
  expect((await send(60_000, itis, { replaces: null })).body).toMatchObject({ id: second.id });
  expect((await send(60_000, itis, { replaces: [first.id] })).body).toMatchObject({ id: second.id, status: "posted" });
  expect((await balances(l))["expense.wages"]).toBe(60_000);
  expect(await live()).toEqual([second.id]);
});

it("a payroll summary corrected is put right in the books at once, with wages of the month already in the bank", async () => {
  l = await lab("E");
  await l.w.ok("POST", `${l.w.base}/payroll/employees`, { fullName: "Alex Invented", payBasis: "salary", monthlySalary: "1900.00" });
  const send = (gross: string, net: string, replaces?: string) => l!.w.ok<{ id: string; status: string }>("POST", `${l!.w.base}/payroll/imports`, { period: "2026-03", runDate: "2026-03-31", csv: `employee,gross,itis,primary,secondary,net\nAlex Invented,${gross},100.00,50.00,60.00,${net}\n`, ...(replaces ? { replaces } : {}) });
  const first = await send("1000.00", "850.00");
  await l.w.ok("POST", `${l.w.base}/movements`, { accountId: l.books.bankAccountId, date: "2026-03-30", narrative: "Casual help", headingId: l.books.headings["Staff costs"], amount: "-70.00" });
  expect(await send("1100.00", "950.00", first.id)).toMatchObject({ id: first.id, status: "posted" });
  expect((await balances(l))["expense.wages"]).toBe(117_000);
});

it("a payroll summary cancelled by mistake can be imported again", async () => {
  l = await lab("E");
  await l.w.ok("POST", `${l.w.base}/payroll/employees`, { fullName: "Alex Invented", payBasis: "salary", monthlySalary: "1900.00" });
  const body = { period: "2026-03", runDate: "2026-03-31", csv: "employee,gross,itis,primary,secondary,net\nAlex Invented,1000.00,100.00,50.00,60.00,850.00\n" };
  const run = await l.w.ok<{ id: string }>("POST", `${l.w.base}/payroll/imports`, body);
  await l.w.ok("POST", `${l.w.base}/payroll/runs/${run.id}/void`, {});
  expect((await l.w.ok<{ status: string }>("POST", `${l.w.base}/payroll/imports`, body)).status).toBe("posted");
  expect((await balances(l))["expense.wages"]).toBe(100_000);
});

it("a card report uploaded twice adds nothing, and a changed row is told instead of added or lost", async () => {
  l = await lab("S1");
  const upload = (rows: string) => l!.w.ok<{ recorded: unknown[]; rejected: Array<{ line: number; reason: string }> }>("POST", `${l!.w.base}/sales/settlements/import`, { provider: "CardCo", csv: `date,gross,fees,reference\n${rows}` });
  const fees = async () => (await balances(l!))["expense.payment_fees"];
  // Two equal payouts of one day in one file are two.
  const rows = "2026-03-05,100.00,2.00,\n2026-03-05,100.00,2.00,\n2026-03-06,50.00,1.00,PO-9\n";
  for (let time = 0; time < 2; time += 1) expect(await upload(rows)).toMatchObject({ rejected: [] });
  expect(await fees()).toBe(500);
  expect((await upload("2026-03-05,100.00,3.00,\n2026-03-06,60.00,1.00,PO-9\n2026-03-07,10.00,0.50,\n")).rejected).toEqual([{ line: 2, reason: "recorded with other amounts" }, { line: 3, reason: "recorded with other amounts" }]);
  expect(await fees()).toBe(550);
  const byHand = await l.w.call<{ error: { code: string } }>("POST", `${l.w.base}/sales/settlements`, { date: "2026-03-06", provider: "CardCo", reference: "PO-9", grossPence: 7_000, feesPence: 100 });
  expect([byHand.status, byHand.body.error.code]).toEqual([409, "SETTLEMENT_RECORDED"]);
});

it("card refunds take their GST off the return, as the card sales put it on", async () => {
  l = await lab("S2");
  const boxes = async () => (await gstView(l!, "2026-07-01", "2026-09-30")).return.boxes;
  await l.w.ok("POST", `${l.w.base}/sales/takings`, { date: "2026-08-05", rows: [{ method: "card", grossPence: 105_000 }] });
  const { id } = await l.w.ok<{ id: string }>("POST", `${l.w.base}/sales/settlements`, { date: "2026-08-06", provider: "CardCo", grossPence: 105_000, feesPence: 0, refundsPence: 21_000 });
  expect(await boxes()).toEqual([80_000, 0, 80_000, 0, 0, 4_000, 0, 4_000]);
  expect(await balances(l)).toMatchObject({ card_clearing: 84_000, gst_control: -4_000, "income.refunds": 20_000 });
  await l.w.ok("POST", `${l.w.base}/sales/settlements/${id}/void`, {});
  // A shop that also sells zero-rated goods by card: the refund is of each kind in the same share.
  await l.w.ok("POST", `${l.w.base}/sales/takings`, { date: "2026-08-07", rows: [{ method: "card", grossPence: 105_000, gstTreatment: "zero_rated" }] });
  const before = await boxes();
  await l.w.ok("POST", `${l.w.base}/sales/settlements`, { date: "2026-08-08", provider: "CardCo", grossPence: 210_000, feesPence: 0, refundsPence: 42_000 });
  expect((await boxes()).map((pence, index) => pence - before[index])).toEqual([-41_000, -21_000, -20_000, 0, 0, -1_000, 0, -1_000]);
});

it("a stock count put right after the next year began opens the next year too", async () => {
  l = await lab("S1", "2027-01-20T10:00:00Z");
  const count = (yearId: string, closingPence: number) => l!.w.call<{ error?: { code: string } }>("POST", `${l!.w.base}/year-end/${yearId}`, { action: "stock", closingPence });
  await count(l.books.yearId, 100_000);
  await l.w.ok("PATCH", `${l.w.base}/financial-years/${l.books.yearId}`, { status: "closed" });
  const next = await l.w.ok<{ id: string }>("POST", `${l.w.base}/financial-years`, { startDate: "2027-01-01", endDate: "2027-12-31" });
  await count(next.id, 50_000);
  expect((await count(l.books.yearId, 30_000)).status).toBe(200);
  expect(await balances(l, "2027-01-01")).toMatchObject({ stock: 50_000, "cos.opening_stock": 30_000, "cos.closing_stock": -80_000 });
});

it("voiding the invoice of an asset takes the asset, its depreciation and its allowance away, and approving it again brings it back", async () => {
  l = await lab("S1");
  const { invoiceId } = await enterPurchase(l.w, l.books, bill("OVEN", "2026-03-20", 500_000), 0);
  await l.w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { coding: [{ headingId: l.books.headings["Stock bought"], amount: "5000.00", gstTreatment: "zero_rated", isAsset: true }] });
  await l.w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment: { status: "unpaid" } });
  const year = (body: unknown) => l!.w.ok("POST", `${l!.w.base}/year-end/${l!.books.yearId}`, body);
  const bridge = async () => (await l!.w.ok<{ assets: Array<{ asset: { id: string } }>; taxBridge: { taxableProfitPence: number } }>("GET", `${l!.w.base}/year-end/${l!.books.yearId}`));
  // Income, so that there is a profit for the allowance to come off.
  await issueSale(l.w, { key: "S", customer: "Cafe", date: "2026-03-21", lines: [{ description: "Work", netPence: 1_000_000, treatment: "standard" }] });
  const [{ asset }] = (await bridge()).assets;
  await l.w.persistence.yearEndRepository.saveAsset({ ...(await l.w.persistence.yearEndRepository.findAsset(l.w.businessId as never, asset.id))!, depreciationRatePercent: 20 });
  await year({ action: "depreciation" });
  await year({ action: "allowances" });
  expect(await balances(l)).toHaveProperty(["expense.depreciation"]);
  expect((await bridge()).taxBridge.taxableProfitPence).toBeLessThan(1_000_000);
  await l.w.ok("POST", `/api/invoices/${invoiceId}/void`, {});
  expect(await balances(l)).toEqual({ trade_debtors: 1_000_000, "income.sales": -1_000_000 });
  await year({ action: "allowances" });
  const after = await bridge();
  expect([after.assets, after.taxBridge.taxableProfitPence]).toEqual([[], 1_000_000]);
  // Reviewed again, with another price: it is in the register as it is in the books.
  const { updatedAt } = await l.w.ok<{ updatedAt: string }>("GET", `/api/invoices/${invoiceId}`);
  await l.w.ok("POST", `/api/invoices/${invoiceId}/correct`, { seen: updatedAt });
  await l.w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { subtotal: "4000.00", total: "4000.00", coding: [{ headingId: l.books.headings["Stock bought"], amount: "4000.00", gstTreatment: "zero_rated", isAsset: true }] });
  await l.w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment: { status: "unpaid" } });
  expect(await balances(l)).toMatchObject({ fixed_assets: 400_000 });
  await year({ action: "allowances" });
  const back = await l.w.ok<{ assets: Array<{ asset: { costPence: number } }>; taxBridge: { taxableProfitPence: number } }>("GET", `${l.w.base}/year-end/${l.books.yearId}`);
  expect(back.assets.map((row) => row.asset.costPence)).toEqual([400_000]);
  expect(back.taxBridge.taxableProfitPence).toBeLessThan(1_000_000);
});

it("an asset whose invoice is voided after its year was approved gives the allowance back in the open year", async () => {
  l = await lab("S1", "2027-01-20T10:00:00Z");
  const { invoiceId } = await enterPurchase(l.w, l.books, bill("OVEN", "2026-03-20", 500_000), 0);
  await l.w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { coding: [{ headingId: l.books.headings["Stock bought"], amount: "5000.00", gstTreatment: "zero_rated", isAsset: true }] });
  await l.w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment: { status: "unpaid" } });
  await issueSale(l.w, { key: "S", customer: "Cafe", date: "2026-03-21", lines: [{ description: "Work", netPence: 1_000_000, treatment: "standard" }] });
  interface Year { checks: Array<{ key: string; status: string }>; taxBridge: { taxableProfitPence: number } }
  const path = (yearId: string) => `${l!.w.base}/year-end/${yearId}`;
  const { checks, taxBridge } = await l.w.ok<Year>("GET", path(l.books.yearId));
  await l.w.ok("POST", path(l.books.yearId), { action: "approve", notes: Object.fromEntries(checks.filter((check) => check.status === "open").map((check) => [check.key, "fine"])) });
  await l.w.ok("PATCH", `${l.w.base}/financial-years/${l.books.yearId}`, { status: "closed" });
  const next = await l.w.ok<{ id: string }>("POST", `${l.w.base}/financial-years`, { startDate: "2027-01-01", endDate: "2027-12-31" });
  await l.w.ok("POST", `/api/invoices/${invoiceId}/void`, {});
  const given = 1_000_000 - taxBridge.taxableProfitPence;
  expect(given).toBeGreaterThan(0);
  expect((await l.w.ok<Year>("GET", path(next.id))).taxBridge.taxableProfitPence).toBe(given);
});

it("a customer who pays too much: the line waits for the rest, and only for it", async () => {
  l = await lab("S1");
  const sale = (key: string, date: string, netPence: number) => issueSale(l!.w, { key, customer: "Quay Cafe", date, lines: [{ description: "Work", netPence, treatment: "standard" }] });
  const first = await sale("A", "2026-03-21", 5_000);
  await statement(l, "2026-04-01", "2026-04-30", [{ date: "2026-04-05", narrative: "QUAY CAFE", amountPence: 7_500 }]);
  const { id } = await movementCalled(l, "QUAY CAFE");
  await l.w.ok("POST", `${l.w.base}/bank/allocations`, { movementId: id, parts: [{ source: "sales_invoice", itemId: first.id, amountPence: 5_000 }] });
  const waiting = await review(l);
  expect(waiting.lines).toMatchObject([{ movementId: id, amountPence: 2_500, ofPence: 7_500 }]);
  expect(waiting.proposals).toEqual({});
  const answer = (choice: unknown) => l!.w.call<{ rule: unknown }>("POST", `${l!.w.base}/review/${id}`, { choice });
  // What takes the whole line would undo the match.
  expect((await answer({ kind: "owner_in" })).status).toBeGreaterThanOrEqual(400);
  // The next sale of that very amount is proposed for the rest.
  const second = await sale("B", "2026-04-02", 2_500);
  expect((await review(l)).proposals[id]).toMatchObject({ choice: { kind: "invoice", itemId: second.id }, basis: "invoice" });
  expect((await answer({ kind: "invoice", source: "sales_invoice", itemId: second.id })).status).toBe(200);
  expect(await balances(l)).toEqual({ [l.bankKey]: 7_500, "income.sales": -7_500 });
  expect((await review(l)).total).toBe(0);
  // Or it is something else: only the rest goes there, and no rule is learned from it.
  await l.w.ok("POST", `${l.w.base}/bank/allocations`, { movementId: id, parts: [{ source: "sales_invoice", itemId: second.id, amountPence: 0 }] });
  expect((await answer({ kind: "category", headingId: l.books.headings["Sales"] })).body).toMatchObject({ rule: null });
  expect(await balances(l)).toEqual({ [l.bankKey]: 7_500, trade_debtors: 2_500, "income.sales": -10_000 });
  expect((await review(l)).total).toBe(0);
});

it("a collection taken off its sale leaves the whole line waiting, not filed where only its rest was", async () => {
  l = await lab("S2");
  const sale = await issueSale(l.w, { key: "S", customer: "Quay Cafe", date: "2026-08-10", lines: [{ description: "Work", netPence: 10_000, treatment: "standard" }] });
  await statement(l, "2026-08-01", "2026-08-31", [{ date: "2026-08-20", narrative: "QUAY CAFE", amountPence: 15_750 }]);
  const { id } = await movementCalled(l, "QUAY CAFE");
  const collected = (amountPence: number) => l!.w.ok("POST", `${l!.w.base}/bank/allocations`, { movementId: id, parts: [{ source: "sales_invoice", itemId: sale.id, amountPence }] });
  await collected(10_500);
  await l.w.ok("POST", `${l.w.base}/review/${id}`, { choice: { kind: "category", headingId: l.books.headings["Sales"] } });
  expect(await balances(l)).toEqual({ [l.bankKey]: 15_750, "income.sales": -15_000, gst_control: -750 });
  await collected(0);
  expect(await balances(l)).toEqual({ [l.bankKey]: 15_750, trade_debtors: 10_500, "income.sales": -10_000, gst_control: -500, suspense: -15_750 });
  expect((await review(l)).lines).toMatchObject([{ movementId: id, amountPence: 15_750 }]);
});

it("a movement, a transfer or an adjustment sent again after a lost answer is not entered twice", async () => {
  l = await lab("S1");
  const { base } = l.w;
  const bodies: Array<[string, Record<string, unknown>]> = [
    [`${base}/movements`, { accountId: l.books.cashAccountId, date: "2026-03-30", narrative: "Stamps", headingId: l.books.headings["Phone"], amount: "-10.00" }],
    [`${base}/transfers`, { fromAccountId: l.books.bankAccountId, toAccountId: l.books.cashAccountId, date: "2026-03-30", amount: "50.00", headingId: l.books.headings["Owner drawings"] }],
    [`${base}/ledger/adjustments`, { kind: "off_bank", account: "expense.office", direction: "cost", date: "2026-03-30", amountPence: 700, explanation: "home phone" }],
  ];
  for (const [path, body] of bodies) {
    const first = await l.w.ok<Record<string, unknown>>("POST", path, { clientKey: "guard-send-1", ...body });
    expect(await l.w.ok("POST", path, { clientKey: "guard-send-1", ...body })).toEqual(first);
    // Changed after the lost answer: it says that the first one was saved.
    const changed = await l.w.call<{ error: { code: string } }>("POST", path, { clientKey: "guard-send-2", previousKeys: ["guard-send-1"], ...body });
    expect([changed.status, changed.body.error.code]).toEqual([409, "ALREADY_SAVED"]);
  }
  const once = await balances(l);
  expect(once).toMatchObject({ [l.bankKey]: -5_000, [l.cashKey]: 4_000, owner_capital: -700 });
  // Another one, with its own key, is another one.
  for (const [path, body] of bodies) await l.w.ok("POST", path, { clientKey: "guard-send-3", ...body });
  expect(await balances(l)).toEqual(Object.fromEntries(Object.entries(once).map(([account, pence]) => [account, pence * 2])));
});

it("a statement that is in another account already is not entered in this one without asking", async () => {
  l = await lab("S1");
  const second = await l.w.ok<{ id: string }>("POST", `${l.w.base}/money-accounts`, { name: "Second bank", kind: "bank" });
  const lines = [{ date: "2026-03-05", narrative: "SHOP ONE", amountPence: -1_234 }, { date: "2026-03-06", narrative: "SHOP TWO", amountPence: -4_321 }];
  await statement(l, "2026-03-01", "2026-03-31", lines);
  const file = { accountId: second.id, csv: csvOf(lines) };
  expect((await l.w.ok<{ alsoIn: { id: string } | null }>("POST", `${l.w.base}/statement-imports/preview`, file)).alsoIn).toMatchObject({ id: l.books.bankAccountId });
  const refused = await l.w.call<{ error: { code: string } }>("POST", `${l.w.base}/statement-imports`, file);
  expect([refused.status, refused.body.error.code]).toEqual([422, "IN_ANOTHER_ACCOUNT"]);
  expect(await movements(l)).toHaveLength(2);
  // The owner says that it is of this account all the same.
  expect((await l.w.ok<{ imported: number }>("POST", `${l.w.base}/statement-imports`, { ...file, inBoth: true })).imported).toBe(2);
  // A file with a line of its own is another statement.
  expect((await statement(l, "2026-03-07", "2026-03-31", [{ date: "2026-03-07", narrative: "SHOP THREE", amountPence: -99 }], { accountId: second.id })).status).toBe(201);
});

it("the GST account says what the return says, however many times a line was corrected", async () => {
  l = await lab("S2");
  await statement(l, "2026-08-01", "2026-08-31", [{ date: "2026-08-05", narrative: "PAPER SHOP", amountPence: -21_000 }, { date: "2026-08-06", narrative: "WALK IN", amountPence: 42_000 }]);
  const file = async (narrative: string, heading: string | null) => l!.w.ok("PATCH", `${l!.w.base}/statement-imports/tray/${(await movementCalled(l!, narrative)).id}`, { headingId: heading && l!.books.headings[heading] });
  for (const [narrative, headings] of [["PAPER SHOP", ["Phone", null, "Premises"]], ["WALK IN", ["Sales", null, "Sales"]]] as const) for (const heading of headings) await file(narrative, heading);
  const { report } = await l.w.ok<{ report: Record<"charged" | "reclaimed" | "owed", { pence: number }> }>("GET", `${l.w.base}/reports/gst?from=2026-07-01&to=2026-09-30`);
  const { boxes } = (await gstView(l, "2026-07-01", "2026-09-30")).return;
  expect(boxes.slice(5)).toEqual([2_000, 1_000, 1_000]);
  expect([report.charged.pence, report.reclaimed.pence, report.owed.pence]).toEqual(boxes.slice(5));
});

/** A run of March for people on these salaries, in the books and not paid yet. */
async function postedRun(of: Lab, salaries: string[], over: { period?: string; runDate?: string } = {}) {
  const lines = [];
  for (const [index, monthlySalary] of salaries.entries()) lines.push({ employeeId: (await of.w.ok<{ id: string }>("POST", `${of.w.base}/payroll/employees`, { fullName: `Person ${index + 1} Invented`, payBasis: "salary", monthlySalary })).id });
  const run = await of.w.ok<{ id: string; grossPence: number; netPence: number; itisPence: number; primaryPence: number; secondaryPence: number; lines: Array<{ employeeId: string; netPence: number }> }>("POST", `${of.w.base}/payroll/runs`, { period: "2026-03", runDate: "2026-03-20", ...over, lines });
  await of.w.ok("POST", `${of.w.base}/payroll/runs/${run.id}/post`, {});
  return run;
}
const answerWith = (of: Lab, movementId: string, choice: unknown) => of.w.call("POST", `${of.w.base}/review/${movementId}`, { choice, proposal: "accepted" });

it("wages that reach the bank after their pay run is in the books pay it, one person at a time, and are no second cost", async () => {
  l = await lab("E");
  await l.w.ok("POST", `${l.w.base}/bank/rules`, { descriptionContains: "WAGES", headingId: l.books.headings["Staff costs"] });
  const run = await postedRun(l, ["900.00", "700.00"]);
  const [first, second] = run.lines.map((line) => line.netPence);
  // The same pay of the month before is of no run here: the rule files it.
  expect((await statement(l, "2026-02-01", "2026-02-28", [{ date: "2026-02-26", narrative: "WAGES FEBRUARY", amountPence: -first }], { balances: false })).body.codedByRules).toBe(1);
  const cost = run.grossPence + first;
  const imported = await statement(l, "2026-03-01", "2026-03-31", [
    { date: "2026-03-22", narrative: "WAGES P ONE", amountPence: -first },
    { date: "2026-03-23", narrative: "P TWO", amountPence: -second },
    { date: "2026-03-24", narrative: "SHOP", amountPence: -1_000 },
  ], { balances: false });
  expect(imported.body).toMatchObject({ imported: 3, codedByRules: 0 });
  expect((await balances(l))["expense.wages"]).toBe(cost);
  const queue = await review(l);
  const id = async (narrative: string) => (await movementCalled(l!, narrative)).id;
  const pay = { choice: { kind: "invoice", source: "net_pay", itemId: run.id }, label: "2026-03", sure: true };
  expect(queue.proposals[await id("WAGES P ONE")]).toMatchObject(pay);
  // The amount alone says it is one person's pay.
  expect(queue.proposals[await id("P TWO")]).toMatchObject(pay);
  expect(queue.proposals[await id("SHOP")]).toBeUndefined();
  expect((await answerWith(l, await id("WAGES P ONE"), pay.choice)).status).toBe(200);
  expect(await balances(l)).toMatchObject({ "expense.wages": cost, wages_payable: -second });
  // It may still be something else, and nobody is told what each person is paid.
  expect((await l.w.call("POST", `${l.w.base}/review/${await id("P TWO")}`, { choice: { kind: "category", headingId: l.books.headings["Phone"] }, keepRule: false })).status).toBe(200);
  expect(await l.w.ok("GET", `${l.w.base}/bank/open-items`)).toEqual(expect.arrayContaining([expect.not.objectContaining({ partsPence: expect.anything() })]));
  expect(JSON.stringify(await l.w.ok("GET", `${l.w.base}/bank/open-items`))).not.toContain("partsPence");

  // More than what is left: the run takes its part and the rest waits for its own answer.
  await statement(l, "2026-04-01", "2026-04-10", [{ date: "2026-04-01", narrative: "WAGES P TWO", amountPence: -(second + 2_500) }], { balances: false });
  const late = await id("WAGES P TWO");
  expect((await review(l)).proposals[late]).toMatchObject({ choice: pay.choice, sure: false });
  expect((await answerWith(l, late, pay.choice)).status).toBe(200);
  const after = await balances(l);
  expect([after["expense.wages"], after.wages_payable ?? 0]).toEqual([cost, 0]);
  expect((await review(l)).lines).toContainEqual(expect.objectContaining({ movementId: late, amountPence: 2_500, ofPence: second + 2_500 }));
  expect((await answerWith(l, late, pay.choice)).status).toBe(400); // nothing of the run is left to pay
  // With no run waiting to be paid, the rule files wages as always.
  expect((await statement(l, "2026-05-01", "2026-05-31", [{ date: "2026-05-20", narrative: "WAGES CASUAL", amountPence: -5_000 }], { balances: false })).body.codedByRules).toBe(1);
});

it("the tax and the contributions of a pay run are paid from the bank as what they are, and the run cannot be cancelled under them", async () => {
  l = await lab("E");
  for (const text of ["REVENUE JERSEY", "SOCIAL SECURITY"]) await l.w.ok("POST", `${l.w.base}/bank/rules`, { descriptionContains: text, headingId: l.books.headings["Staff costs"] });
  const run = await postedRun(l, ["900.00", "700.00"]);
  const contributions = run.primaryPence + run.secondaryPence;
  const imported = await statement(l, "2026-04-01", "2026-04-30", [
    { date: "2026-04-10", narrative: "REVENUE JERSEY ITIS", amountPence: -(run.itisPence - 100) },
    { date: "2026-04-11", narrative: "REVENUE JERSEY", amountPence: -100 },
    { date: "2026-04-12", narrative: "SOCIAL SECURITY JSY", amountPence: -contributions },
    { date: "2026-04-13", narrative: "TAX OFFICE", amountPence: -5_000 },
  ]);
  expect(imported.body).toMatchObject({ imported: 4, codedByRules: 0 });
  const before = await balances(l);
  const id = async (narrative: string) => (await movementCalled(l!, narrative)).id;
  const choice = (source: string) => ({ kind: "invoice", source, itemId: "2026-03" });
  const first = await review(l);
  expect(first.proposals[await id("REVENUE JERSEY ITIS")]).toMatchObject({ choice: choice("itis_payment"), label: "2026-03", sure: false });
  expect(first.proposals[await id("SOCIAL SECURITY JSY")]).toMatchObject({ choice: choice("contributions_payment"), sure: true });
  expect(first.proposals[await id("TAX OFFICE")]).toBeUndefined();
  expect(first.owed).toContainEqual({ source: "itis_payment", itemId: "2026-03", label: "2026-03", date: "2026-03-20", leftPence: -run.itisPence });
  for (const [narrative, source] of [["REVENUE JERSEY ITIS", "itis_payment"], ["SOCIAL SECURITY JSY", "contributions_payment"]]) expect((await answerWith(l, await id(narrative), choice(source))).status).toBe(200);
  // What is left of the tax is now the other line's amount.
  expect((await review(l)).proposals[await id("REVENUE JERSEY")]).toMatchObject({ choice: choice("itis_payment"), sure: true });
  expect((await answerWith(l, await id("REVENUE JERSEY"), choice("itis_payment"))).status).toBe(200);
  const paid = await balances(l);
  expect([paid.itis_payable ?? 0, paid.social_security_payable ?? 0]).toEqual([0, 0]);
  expect([paid["expense.wages"], paid["expense.employer_contributions"]]).toEqual([run.grossPence, before["expense.employer_contributions"]]);

  const cancel = () => l!.w.call<{ error?: { code: string } }>("POST", `${l!.w.base}/payroll/runs/${run.id}/void`, {});
  expect((await cancel()).body.error?.code).toBe("PAY_RUN_HAS_PAYMENTS");
  // Undone from Movements, where the refusal sends: the lines wait again and the run can be cancelled.
  for (const movement of await l.w.ok<Array<{ id: string; settles?: { items: Array<{ source: string; itemId: string }> } }>>("GET", `${l.w.base}/movements?yearId=${l.books.yearId}`)) {
    if (movement.settles) await l.w.ok("POST", `${l.w.base}/bank/allocations`, { movementId: movement.id, parts: movement.settles.items.map((item) => ({ ...item, amountPence: 0 })) });
  }
  expect((await review(l)).total).toBe(4);
  expect((await cancel()).status).toBe(200);
  expect(await balances(l)).toEqual({ [l.bankKey]: -(run.itisPence + contributions + 5_000), suspense: run.itisPence + contributions + 5_000 });
});

it("a month of pay calculated again and added again is asked about once, and a second pay is still possible", async () => {
  l = await lab("E");
  const first = await postedRun(l, ["500.00"]);
  await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-20", narrative: "WAGES P ONE", amountPence: -first.netPence }]);
  await l.w.ok("POST", `${l.w.base}/bank/allocations`, { movementId: (await movementCalled(l, "WAGES P ONE")).id, parts: [{ source: "net_pay", itemId: first.id, amountPence: first.netPence }] });
  const before = await balances(l);
  const draft = (line: object = {}) => l!.w.ok<{ id: string; primaryPence: number }>("POST", `${l!.w.base}/payroll/runs`, { period: "2026-03", runDate: "2026-03-25", lines: [{ employeeId: first.lines[0].employeeId, ...line }] });
  const add = (id: string, body: object = {}) => l!.w.ok<{ id?: string; status?: string; already?: object }>("POST", `${l!.w.base}/payroll/runs/${id}/post`, body);
  const again = await draft();
  // On top of the other pay of the month its contributions are higher: it is worked out as a second pay until somebody says that it is not.
  expect(again.primaryPence).toBeGreaterThan(first.primaryPence);
  expect(await add(again.id)).toEqual({ already: { runs: [{ id: first.id, runDate: "2026-03-20", netPence: first.netPence }], all: true } });
  expect(await balances(l)).toEqual(before);
  // It is that one: it takes its place, with its own payment still on it.
  expect(await add(again.id, { replaces: first.id })).toMatchObject({ id: first.id, status: "posted" });
  expect(await balances(l)).toEqual(before);
  const { runs } = await l.w.ok<{ runs: Array<{ id: string; status: string }> }>("GET", `${l.w.base}/payroll/runs`);
  expect(Object.fromEntries(runs.map((run) => [run.id, run.status]))).toEqual({ [first.id]: "posted", [again.id]: "void" });
  // Or it is another pay, a bonus.
  const bonus = await draft({ grossPence: 10_000 });
  expect(await add(bonus.id)).toHaveProperty("already");
  expect(await add(bonus.id, { replaces: null })).toMatchObject({ id: bonus.id, status: "posted" });
  expect((await balances(l))["expense.wages"]).toBe(before["expense.wages"] + 10_000);
});

it("a payroll summary corrected to less after the bank paid it leaves what was paid over to be answered", async () => {
  l = await lab("E");
  await l.w.ok("POST", `${l.w.base}/payroll/employees`, { fullName: "Alex Invented", payBasis: "salary", monthlySalary: "1900.00" });
  const send = (gross: string, net: string, replaces?: string) => l!.w.ok<{ id: string }>("POST", `${l!.w.base}/payroll/imports`, { period: "2026-03", runDate: "2026-03-31", csv: `employee,gross,itis,primary,secondary,net\nAlex Invented,${gross},100.00,50.00,60.00,${net}\n`, ...(replaces ? { replaces } : {}) });
  const run = await send("1000.00", "850.00");
  await statement(l, "2026-03-01", "2026-04-30", [{ date: "2026-03-31", narrative: "ALEX PAY", amountPence: -80_000 }, { date: "2026-04-02", narrative: "ALEX REST", amountPence: -5_000 }]);
  const [pay, rest] = [(await movementCalled(l, "ALEX PAY")).id, (await movementCalled(l, "ALEX REST")).id];
  for (const [movementId, amountPence] of [[pay, 80_000], [rest, 5_000]] as const) await l.w.ok("POST", `${l.w.base}/bank/allocations`, { movementId, parts: [{ source: "net_pay", itemId: run.id, amountPence }] });
  expect((await review(l)).total).toBe(0);
  // £100 less: the last payment is free again, and so is £50 of the one before.
  await send("900.00", "750.00", run.id);
  const after = await balances(l);
  expect([after["expense.wages"], after.wages_payable ?? 0, after[l.bankKey]]).toEqual([90_000, 0, -85_000]);
  expect((await review(l)).lines.map((line) => [line.movementId, line.amountPence])).toEqual(expect.arrayContaining([[pay, 5_000], [rest, 5_000]]));
});

it("a pay run cancelled while somebody matches its payment is left owing nothing", async () => {
  l = await lab("E");
  const run = await postedRun(l, ["900.00"]);
  await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-20", narrative: "WAGES P ONE", amountPence: -run.netPence }]);
  const movementId = (await movementCalled(l, "WAGES P ONE")).id;
  // The match comes in once the cancelling has looked at what paid the run, and has time to finish if nothing holds it.
  const { ledgerStore } = l.w.persistence;
  const voidSource = ledgerStore.voidSource.bind(ledgerStore);
  let looked!: () => void;
  const looking = new Promise<void>((resolve) => { looked = resolve; });
  vi.spyOn(ledgerStore, "voidSource").mockImplementationOnce(async (...asked) => {
    looked();
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    return voidSource(...asked);
  });
  const cancelling = l.w.call("POST", `${l.w.base}/payroll/runs/${run.id}/void`, {});
  await looking;
  const matching = l.w.call("POST", `${l.w.base}/bank/allocations`, { movementId, parts: [{ source: "net_pay", itemId: run.id, amountPence: run.netPence }] });
  expect((await cancelling).status).toBe(200);
  expect((await matching).status).toBe(404); // the run it would pay is no more
  expect((await balances(l)).wages_payable ?? 0).toBe(0);
  expect((await review(l)).lines.map((line) => line.movementId)).toEqual([movementId]);
});

it("the import sees all that a pay run is owed in PostgreSQL too, inside its one transaction", async () => {
  l = await lab("E", undefined, "postgres");
  for (const text of ["REVENUE JERSEY", "SOCIAL SECURITY"]) await l.w.ok("POST", `${l.w.base}/bank/rules`, { descriptionContains: text, headingId: l.books.headings["Staff costs"] });
  const run = await postedRun(l, ["1900.00"]);
  expect((await statement(l, "2026-04-01", "2026-04-30", [
    { date: "2026-04-10", narrative: "REVENUE JERSEY ITIS", amountPence: -run.itisPence },
    { date: "2026-04-12", narrative: "SOCIAL SECURITY JSY", amountPence: -(run.primaryPence + run.secondaryPence) },
  ])).body).toMatchObject({ imported: 2, codedByRules: 0 });
});

it("an invoice paid in two parts from the review is one cost, and a sale collected in two is one sale", async () => {
  l = await lab("S1");
  for (const [text, heading] of [["HARBOUR COFFEE", "Stock bought"], ["QUAY CAFE", "Sales"]]) await l.w.ok("POST", `${l.w.base}/bank/rules`, { descriptionContains: text, headingId: l.books.headings[heading] });
  const invoiceId = await purchase(l, bill("HCR-552", "2026-03-04", 30_000, { supplier: "Harbour Coffee Roasters" }));
  const sale = await issueSale(l.w, { key: "SPLIT", customer: "Quay Cafe", date: "2026-03-05", lines: [{ description: "Work", netPence: 30_000, treatment: "standard" }] });
  const owedBy = { purchase_invoice: { source: "purchase_invoice", itemId: invoiceId, label: "Harbour Coffee Roasters: N-HCR-552", date: "2026-03-04", leftPence: -30_000 }, sales_invoice: expect.objectContaining({ source: "sales_invoice", itemId: sale.id, leftPence: 30_000 }) };
  await statement(l, "2026-03-01", "2026-03-31", [
    { date: "2026-03-14", narrative: "HARBOUR COFFEE PART 1", amountPence: -20_000 },
    { date: "2026-03-15", narrative: "QUAY CAFE PART 1", amountPence: 20_000 },
    { date: "2026-03-20", narrative: "HARBOUR COFFEE PART 2", amountPence: -10_000 },
    { date: "2026-03-21", narrative: "QUAY CAFE PART 2", amountPence: 15_000 },
  ]);
  const queue = await review(l);
  expect(queue.owed).toEqual(expect.arrayContaining([owedBy.purchase_invoice, owedBy.sales_invoice]));
  const called = (narrative: string) => queue.lines.find((line) => line.narrative === narrative)!;
  for (const [narrative, itemId, heading] of [["HARBOUR COFFEE PART 1", invoiceId, "Stock bought"], ["QUAY CAFE PART 1", sale.id, "Sales"]]) {
    // That invoice or another purchase of theirs: neither is marked, and both are a tap away.
    expect(queue.proposals[called(narrative).movementId]).toBeUndefined();
    expect(called(narrative).answers.slice(0, 2)).toEqual([expect.objectContaining({ kind: "item", itemId }), expect.objectContaining({ kind: "heading", headingId: l.books.headings[heading] })]);
  }
  const pay = async (narrative: string, source: string, itemId: string) => (await l!.w.call("POST", `${l!.w.base}/review/${called(narrative).movementId}`, { choice: { kind: "invoice", source, itemId } })).status;
  expect(await pay("HARBOUR COFFEE PART 1", "sales_invoice", sale.id)).toBe(400); // money out collects nothing
  expect(await pay("HARBOUR COFFEE PART 1", "purchase_invoice", invoiceId)).toBe(200);
  expect(await balances(l)).toMatchObject({ "cos.purchases": 30_000, trade_creditors: -10_000 });
  expect((await review(l)).owed).toContainEqual({ ...owedBy.purchase_invoice, leftPence: -10_000 });
  expect([await pay("HARBOUR COFFEE PART 2", "purchase_invoice", invoiceId), await pay("QUAY CAFE PART 1", "sales_invoice", sale.id), await pay("QUAY CAFE PART 2", "sales_invoice", sale.id)]).toEqual([200, 200, 200]);
  const after = await balances(l);
  expect([after["cos.purchases"], after.trade_creditors ?? 0, after["income.sales"], after.trade_debtors ?? 0, after[l.bankKey]]).toEqual([30_000, 0, -30_000, 0, 5_000]);
  // What the customer paid over what was left waits for its own answer.
  expect((await review(l)).lines).toEqual([expect.objectContaining({ narrative: "QUAY CAFE PART 2", amountPence: 5_000, ofPence: 15_000 })]);
});

it("another purchase from a supplier with an unpaid invoice is still filed as one, and a line that names nobody may be given the invoice", async () => {
  l = await lab("S1");
  const invoiceId = await purchase(l, bill("OPEN", "2026-03-04", 30_000, { supplier: "Harbour Coffee Roasters" }));
  await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-14", narrative: "HARBOUR COFFEE SHOP", amountPence: -450 }, { date: "2026-03-16", narrative: "CARD 8841", amountPence: -5_000 }]);
  const id = async (narrative: string) => (await movementCalled(l!, narrative)).id;
  expect((await l.w.call("POST", `${l.w.base}/review/${await id("HARBOUR COFFEE SHOP")}`, { choice: { kind: "category", headingId: l.books.headings["Stock bought"] } })).status).toBe(200);
  expect(await balances(l)).toMatchObject({ "cos.purchases": 30_450, trade_creditors: -30_000 });
  expect((await l.w.call("POST", `${l.w.base}/review/${await id("CARD 8841")}`, { choice: { kind: "invoice", source: "purchase_invoice", itemId: invoiceId } })).status).toBe(200);
  expect(await balances(l)).toEqual({ "cos.purchases": 30_450, trade_creditors: -25_000, [l.bankKey]: -5_450 });
});

it("a movement that answered a line of the bank cannot be deleted: the line would be nowhere", async () => {
  l = await lab("S1");
  const typed = { accountId: l.books.bankAccountId, headingId: l.books.headings["Premises"], amount: "-500.00" };
  const { id } = await l.w.ok<{ id: string }>("POST", `${l.w.base}/movements`, { ...typed, date: "2026-03-30", narrative: "Rent typed" });
  expect((await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-31", narrative: "RENT MARCH", amountPence: -50_000 }])).body).toMatchObject({ imported: 0, counts: { alreadyRecorded: 1 } });
  expect(await l.w.call("DELETE", `${l.w.base}/movements/${id}`)).toMatchObject({ status: 409, body: { error: { code: "MOVEMENT_ANSWERS_BANK" } } });
  expect(await l.w.call("PATCH", `${l.w.base}/movements/${id}`, { accountId: l.books.cashAccountId })).toMatchObject({ status: 409, body: { error: { code: "MOVEMENT_ANSWERS_BANK" } } });
  expect((await balances(l))[l.bankKey]).toBe(-50_000);
  // Typed twice by mistake: the one the bank does not know goes as always, though the statement covers its day.
  const twice = await l.w.ok<{ id: string }>("POST", `${l.w.base}/movements`, { ...typed, date: "2026-03-30", narrative: "Rent typed again" });
  expect((await l.w.call("DELETE", `${l.w.base}/movements/${twice.id}`)).status).toBeLessThan(300);
  expect((await balances(l))[l.bankKey]).toBe(-50_000);
});

it("a transfer typed by hand that answered a line of the bank stays, also after its text is corrected", async () => {
  l = await lab("S1");
  const { transferGroupId } = await l.w.ok<{ transferGroupId: string }>("POST", `${l.w.base}/transfers`, { fromAccountId: l.books.bankAccountId, toAccountId: l.books.cashAccountId, date: "2026-03-30", amount: "80.00", headingId: l.books.headings["Premises"], narrative: "To the till" });
  expect((await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-30", narrative: "CASH OUT", amountPence: -8_000 }])).body).toMatchObject({ imported: 0, counts: { alreadyRecorded: 1 } });
  await l.w.ok("PATCH", `${l.w.base}/transfers/${transferGroupId}`, { narrative: "To the till, March" });
  expect(await l.w.call("DELETE", `${l.w.base}/transfers/${transferGroupId}`)).toMatchObject({ status: 409, body: { error: { code: "MOVEMENT_ANSWERS_BANK" } } });
  expect((await balances(l))[l.bankKey]).toBe(-8_000);
});

it("a line has one place whichever route files it: the owner's money takes no category, and a filed line no suggestion", async () => {
  l = await lab("S1");
  const invoiceId = await purchase(l, bill("DIRECT", "2026-03-20", 10_000));
  await statement(l, "2026-03-01", "2026-03-31", [{ date: "2026-03-25", narrative: "OWN", amountPence: -3_000 }, { date: "2026-03-26", narrative: "SUPPLIER DIRECT", amountPence: -10_000 }]);
  const [own, paid] = [await movementCalled(l, "OWN"), await movementCalled(l, "SUPPLIER DIRECT")];
  const file = (id: string) => l!.w.call("PATCH", `${l!.w.base}/statement-imports/tray/${id}`, { headingId: l!.books.headings["Phone"] });
  await l.w.ok("PATCH", `${l.w.base}/bank/movements/${own.id}/kind`, { kind: "owner_out" });
  expect((await file(own.id)).status).toBe(409);
  expect((await file(paid.id)).status).toBe(200);
  const answer = await l.w.ok<unknown>("POST", `${l.w.base}/bank/suggestions`, { confirmations: [{ movementId: paid.id, source: "purchase_invoice", itemId: invoiceId }] });
  expect(JSON.stringify(answer)).toContain("LINE_NOT_WAITING");
});
