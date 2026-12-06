import { describe, expect, it } from "vitest";

import { addMonths, distribute, roundDiv } from "../../../src/modules/sales/arithmetic";
import { acceptBadDebtRelief, listBadDebts, reliefEligibleOn, writeOffInvoice } from "../../../src/modules/sales/bad-debts";
import { issueSalesInvoice } from "../../../src/modules/sales/invoices";
import { CONTROL, SYSTEM } from "../../../src/modules/ledger/standard-chart";
import { fixedProfileReader, registeredProfile, salesKit, MODES } from "../../helpers/synthetic/sales";

describe.each(MODES)("bad debts (%s)", (mode) => {
  it("makes an invoice dated 2026-01-10 and written off on 2026-03-01 relief-eligible from 2026-07-10", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-01-10", lines: [{ description: "Work", netPence: 100000 }] }, kit.ownerId, kit.deps);
    const written = await writeOffInvoice(kit.businessId, invoice.id, { date: "2026-03-01" }, kit.ownerId, kit.deps);
    expect(written).toMatchObject({ writtenOffOn: "2026-03-01", badDebtNetPence: 100000, badDebtGstPence: 5000 });
    expect(await reliefEligibleOn(written)).toBe("2026-07-10");

    const debts = await listBadDebts(kit.businessId, { from: "2026-01-01", to: "2026-12-31" }, { sales: kit.sales });
    expect(debts).toEqual([expect.objectContaining({ invoiceId: invoice.id, netPence: 100000, gstPence: 5000, reliefEligibleOn: "2026-07-10", reliefAcceptedOn: null })]);
    // Only the net is lost now; the GST stays in debtors until relief.
    let balances = await kit.ledger.balances(kit.businessId, { to: "2026-12-31" });
    expect(balances.get(SYSTEM.badDebts)).toBe(100000);
    expect(balances.get(CONTROL.tradeDebtors)).toBe(5000);
    expect(await kit.sources[0].list(kit.businessId)).toEqual([]);

    await expect(acceptBadDebtRelief(kit.businessId, invoice.id, { date: "2026-07-09" }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "RELIEF_NOT_YET_ELIGIBLE" });
    await acceptBadDebtRelief(kit.businessId, invoice.id, { date: "2026-07-10" }, kit.ownerId, kit.deps);
    balances = await kit.ledger.balances(kit.businessId, { to: "2026-12-31" });
    expect(balances.get(CONTROL.tradeDebtors)).toBe(0);
    expect(balances.get(CONTROL.gst)).toBe(0);
    const [relief] = await kit.ledger.listEntries(kit.businessId, { sourceKind: "bad_debt_relief" });
    expect(relief.lines).toMatchObject([{ account: CONTROL.gst, debitPence: 5000 }, { account: CONTROL.tradeDebtors, creditPence: 5000 }]);
    await expect(acceptBadDebtRelief(kit.businessId, invoice.id, { date: "2026-07-11" }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "ALREADY_DONE" });
  });

  it("writes off only what is still owed on a part-paid invoice, in proportion", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-01-10", lines: [{ description: "Work", netPence: 100000 }] }, kit.ownerId, kit.deps);
    await kit.sources[0].settled(kit.businessId, invoice.id, 52500, "2026-02-01");
    const written = await writeOffInvoice(kit.businessId, invoice.id, { date: "2026-03-01" }, kit.ownerId, kit.deps);
    expect(written).toMatchObject({ badDebtNetPence: 50000, badDebtGstPence: 2500 });
    await expect(writeOffInvoice(kit.businessId, invoice.id, { date: "2026-03-02" }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "ALREADY_DONE" });
  });

  it("refuses to write off a paid invoice", async () => {
    const kit = await salesKit("S1", { mode });
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-01-10", lines: [{ description: "Work", netPence: 1000 }] }, kit.ownerId, kit.deps);
    await kit.sources[0].settled(kit.businessId, invoice.id, 1000, "2026-02-01");
    await expect(writeOffInvoice(kit.businessId, invoice.id, { date: "2026-03-01" }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "NOTHING_OUTSTANDING" });
  });

  it("does the integer arithmetic exactly", () => {
    expect(roundDiv(100000, 5, 100)).toBe(5000);
    expect(roundDiv(105000, 5, 105)).toBe(5000);
    expect(roundDiv(1, 1, 2)).toBe(1);
    expect(distribute(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(distribute(52500, [105000])).toEqual([52500]);
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2026-01-10", 6)).toBe("2026-07-10");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  });
}, 120_000);
