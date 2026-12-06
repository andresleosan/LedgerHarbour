import { describe, expect, it } from "vitest";

import { acceptBadDebtRelief, writeOffInvoice } from "../../../src/modules/sales/bad-debts";
import { issueCreditNote, issueSalesInvoice } from "../../../src/modules/sales/invoices";
import { CONTROL } from "../../../src/modules/ledger/standard-chart";
import { fixedProfileReader, registeredProfile, salesKit } from "../../helpers/synthetic/sales";

describe("customer on the debtors lines", () => {
  it("sets contactId on every trade_debtors line so ageing can group by customer", async () => {
    const kit = await salesKit("S2", { profile: fixedProfileReader(registeredProfile()) });
    const deps = { ...kit.deps, customerContactId: async () => "customer-1" };
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-01-10", lines: [{ description: "Work", netPence: 100000 }] }, kit.ownerId, deps);
    expect(invoice.contactId).toBe("customer-1");
    await issueCreditNote(kit.businessId, invoice.id, { date: "2026-01-20", creditPence: 10500 }, kit.ownerId, deps);
    await writeOffInvoice(kit.businessId, invoice.id, { date: "2026-02-01" }, kit.ownerId, deps);
    await acceptBadDebtRelief(kit.businessId, invoice.id, { date: "2026-08-01" }, kit.ownerId, deps);
    const debtorLines = (await kit.ledger.listEntries(kit.businessId, {})).flatMap((entry) => entry.lines).filter((line) => line.account === CONTROL.tradeDebtors);
    expect(debtorLines).toHaveLength(4);
    const open = await issueSalesInvoice(kit.businessId, { customerName: "Invented Customer Ltd", issueDate: "2026-09-01", lines: [{ description: "More work", netPence: 1000 }] }, kit.ownerId, deps);
    expect(await kit.sources[0].list(kit.businessId)).toMatchObject([{ id: open.id, contactId: "customer-1" }]);
    expect(debtorLines.every((line) => line.contactId === "customer-1")).toBe(true);
  });

  it("an explicit contactId wins over the resolver", async () => {
    const kit = await salesKit("S1");
    const deps = { ...kit.deps, customerContactId: async () => "from-resolver" };
    const invoice = await issueSalesInvoice(kit.businessId, { customerName: "A", contactId: "chosen", issueDate: "2026-01-10", lines: [{ description: "Work", netPence: 1000 }] }, kit.ownerId, deps);
    expect(invoice.contactId).toBe("chosen");
  });
});
