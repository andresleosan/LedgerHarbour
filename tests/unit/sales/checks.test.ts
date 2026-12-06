import { describe, expect, it } from "vitest";

import { confirmUnpaidCustomers, createSalesInboxSource, createUnpaidCustomersCheck, unpaidInvoicesAt } from "../../../src/modules/sales/checks";
import { importSettlementCsv, parseSettlementCsv } from "../../../src/modules/sales/settlements";
import { issueSalesInvoice } from "../../../src/modules/sales/invoices";
import { writeOffInvoice } from "../../../src/modules/sales/bad-debts";
import { salesKit } from "../../helpers/synthetic/sales";

const customer = "Invented Customer Ltd";

describe("year-end close check and inbox", () => {
  it("is open while customers owe money, done once the owner confirms, and done when nobody owes", async () => {
    const kit = await salesKit("S1");
    const check = createUnpaidCustomersCheck(() => kit.deps);
    const range = { from: "2026-01-01", to: "2026-12-31" };
    expect(await check.run(kit.businessId, range)).toMatchObject({ status: "done" });

    const invoice = await issueSalesInvoice(kit.businessId, { customerName: customer, issueDate: "2026-12-20", lines: [{ description: "Work", netPence: 10000 }] }, kit.ownerId, kit.deps);
    expect(await check.run(kit.businessId, range)).toMatchObject({ status: "open", detail: "1 unpaid customer invoice worth £100.00." });
    await confirmUnpaidCustomers(kit.businessId, range, kit.ownerId, kit.deps);
    expect(await check.run(kit.businessId, range)).toMatchObject({ status: "done" });
    expect(await check.key).toBe("unpaid_customers_confirmed");

    // Paid in two parts, the second after the year end: 6000 on 2026-12-28 leaves 4000 owing at the year end; 4000 in January clears it next year.
    kit.allocations.clock.date = "2026-12-28";
    await kit.allocations.writer.allocate(kit.businessId, "m1", [{ source: "sales_invoice", itemId: invoice.id, amountPence: 6000 }], kit.ownerId);
    kit.allocations.clock.date = "2027-01-10";
    await kit.allocations.writer.allocate(kit.businessId, "m2", [{ source: "sales_invoice", itemId: invoice.id, amountPence: 4000 }], kit.ownerId);
    expect((await unpaidInvoicesAt(kit.deps, kit.businessId, "2026-12-31")).map((item) => item.outstandingPence)).toEqual([4000]);
    expect(await unpaidInvoicesAt(kit.deps, kit.businessId, "2027-01-31")).toEqual([]);
  });

  it("puts overdue invoices and claimable relief in the inbox", async () => {
    const kit = await salesKit("S1", { today: "2026-12-01" });
    const inbox = createSalesInboxSource(() => kit.deps);
    const overdue = await issueSalesInvoice(kit.businessId, { customerName: customer, issueDate: "2026-09-01", dueDate: "2026-09-30", lines: [{ description: "Work", netPence: 10000 }] }, kit.ownerId, kit.deps);
    await issueSalesInvoice(kit.businessId, { customerName: customer, issueDate: "2026-11-25", dueDate: "2026-12-25", lines: [{ description: "Work", netPence: 10000 }] }, kit.ownerId, kit.deps);
    const items = await inbox.list(kit.businessId, kit.ownerId);
    expect(items).toMatchObject([{ id: `sales-overdue-${overdue.id}`, kind: "sales_invoice_overdue", dueDate: "2026-09-30", urgency: 2 }]);
    await writeOffInvoice(kit.businessId, overdue.id, { date: "2026-10-01" }, kit.ownerId, kit.deps);
    expect(await inbox.list(kit.businessId, kit.ownerId)).toEqual([]);
  });
});

describe("settlement reports", () => {
  it("reads a payout report and records each row once, listing rows it cannot read", async () => {
    const kit = await salesKit("S1");
    const csv = ["Date,Reference,Gross,Fees,Refunds", "2026-08-10,P-1,1050.00,18.38,21.00", "2026-08-11,P-2,200.00,,", "not a date,P-3,10.00,0,0", "2026-08-12,P-4,10.00,20.00,0"].join("\n");
    expect(parseSettlementCsv(csv, "Invented Pay").rows.map((row) => [row.reference, row.grossPence, row.feesPence, row.refundsPence])).toEqual([["P-1", 105000, 1838, 2100], ["P-2", 20000, 0, 0], ["P-4", 1000, 2000, 0]]);
    const first = await importSettlementCsv(kit.businessId, { provider: "Invented Pay", csv }, kit.ownerId, kit.deps);
    expect(first.recorded.map((row) => row.payoutPence)).toEqual([101062, 20000]);
    expect(first.rejected.map((row) => row.line)).toEqual([4, 5]);
    const again = await importSettlementCsv(kit.businessId, { provider: "Invented Pay", csv }, kit.ownerId, kit.deps);
    expect(again.recorded.map((row) => row.id)).toEqual(first.recorded.map((row) => row.id));
    expect(await kit.sales.listSettlements(kit.businessId)).toHaveLength(2);
  });
});
