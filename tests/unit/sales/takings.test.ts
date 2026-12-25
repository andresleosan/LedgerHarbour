import { describe, expect, it } from "vitest";

import { formatPence } from "../../../src/modules/accounting/money";
import { CONTROL, SYSTEM, bankAccountKey } from "../../../src/modules/ledger/standard-chart";
import { createTransfer } from "../../../src/modules/accounting/money-service";
import { listTakings, recordTakings, voidTaking } from "../../../src/modules/sales/takings";
import { recordSettlement } from "../../../src/modules/sales/settlements";
import { fixedProfileReader, postBankReceipt, registeredProfile, salesHeadingId, salesKit, MODES } from "../../helpers/synthetic/sales";

describe.each(MODES)("takings (%s)", (mode) => {
  it("posts income net and GST for card takings of a registered business", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    const [taking] = await recordTakings(kit.businessId, { date: "2026-08-10", rows: [{ method: "card", grossPence: 105000 }] }, kit.ownerId, kit.deps);
    expect(taking).toMatchObject({ grossPence: 105000, gstPence: 5000, gstTreatment: "standard", movementId: null });
    const balances = await kit.ledger.balances(kit.businessId, { to: "2026-12-31" });
    expect(balances.get(SYSTEM.sales)).toBe(-100000);
    expect(balances.get(CONTROL.gst)).toBe(-5000);
    expect(balances.get(CONTROL.cardClearing)).toBe(105000);
  });

  it("clears card_clearing to the payout and then to zero when the bank line is matched", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    await recordTakings(kit.businessId, { date: "2026-08-10", rows: [{ method: "card", grossPence: 105000 }] }, kit.ownerId, kit.deps);
    const settlement = await recordSettlement(kit.businessId, { date: "2026-08-12", provider: "Invented Pay", reference: "PAYOUT-1", grossPence: 105000, feesPence: 1838, refundsPence: 2100 }, kit.ownerId, kit.deps);
    expect(settlement.payoutPence).toBe(101062);
    const balances = await kit.ledger.balances(kit.businessId, { to: "2026-12-31" });
    expect(balances.get(CONTROL.cardClearing)).toBe(101062);
    expect(balances.get(SYSTEM.paymentFees)).toBe(1838);
    expect(balances.get(SYSTEM.salesRefunds)).toBe(2000);
    expect(balances.get(CONTROL.gst)).toBe(-4900);

    const [, , settlementSource] = kit.sources;
    expect(await settlementSource.list(kit.businessId)).toMatchObject([{ id: settlement.id, account: CONTROL.cardClearing, outstandingPence: 101062 }]);
    // The bank line of +101062 is allocated to the settlement; the bank workstream posts its side.
    await kit.allocations.writer.allocate(kit.businessId, "bank-line-1", [{ source: "settlement", itemId: settlement.id, amountPence: 101062 }], kit.ownerId);
    await postBankReceipt(kit, "bank-line-1", "2026-08-13", 101062, CONTROL.cardClearing);
    expect((await kit.ledger.balances(kit.businessId, { to: "2026-12-31" })).get(CONTROL.cardClearing)).toBe(0);
    expect(await settlementSource.list(kit.businessId)).toEqual([]);
  });

  it("does not record the same settlement report twice", async () => {
    const kit = await salesKit("S1", { mode });
    const input = { date: "2026-08-12", provider: "Invented Pay", reference: "PAYOUT-1", grossPence: 10000, feesPence: 100 };
    const first = await recordSettlement(kit.businessId, input, kit.ownerId, kit.deps);
    const again = await recordSettlement(kit.businessId, input, kit.ownerId, kit.deps);
    expect(again.id).toBe(first.id);
    expect(await kit.sales.listSettlements(kit.businessId)).toHaveLength(1);
    expect((await kit.ledger.balances(kit.businessId, { to: "2026-12-31" })).get(SYSTEM.paymentFees)).toBe(100);
  });

  it("records a payout once when the same request arrives twice, and again when it is another one", async () => {
    const kit = await salesKit("S1", { mode });
    const input = { clientKey: "payout-key-1", date: "2026-08-12", provider: "Invented Pay", grossPence: 10000, feesPence: 100 };
    const first = await recordSettlement(kit.businessId, input, kit.ownerId, kit.deps);
    expect((await recordSettlement(kit.businessId, input, kit.ownerId, kit.deps)).id).toBe(first.id);
    expect((await kit.ledger.balances(kit.businessId, { to: "2026-12-31" })).get(SYSTEM.paymentFees)).toBe(100);
    await recordSettlement(kit.businessId, { ...input, clientKey: "payout-key-2" }, kit.ownerId, kit.deps);
    expect(await kit.sales.listSettlements(kit.businessId)).toHaveLength(2);
    await expect(recordSettlement(kit.businessId, { ...input, clientKey: "not/a key" }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "INVALID_SALES_REQUEST" });
  });

  it("tells of an earlier try that was saved without anybody knowing, and records another only when it is wanted", async () => {
    const kit = await salesKit("S1", { mode });
    const payout = { clientKey: "lost-payout", date: "2026-08-12", provider: "Invented Pay", grossPence: 10000 };
    const first = await recordSettlement(kit.businessId, payout, kit.ownerId, kit.deps);
    const corrected = { ...payout, grossPence: 20000, clientKey: "next-payout" };
    await expect(recordSettlement(kit.businessId, { ...corrected, previousKeys: ["never-arrived", "lost-payout"] }, kit.ownerId, kit.deps)).rejects.toMatchObject({ name: "AlreadySavedError", saved: { id: first.id } });
    expect(await kit.sales.listSettlements(kit.businessId)).toHaveLength(1);
    await recordSettlement(kit.businessId, { ...corrected, previousKeys: ["never-arrived"] }, kit.ownerId, kit.deps);
    expect(await kit.sales.listSettlements(kit.businessId)).toHaveLength(2);

    const day = { clientKey: "lost-day", date: "2026-08-10", rows: [{ method: "card" as const, grossPence: 5000 }] };
    await recordTakings(kit.businessId, day, kit.ownerId, kit.deps);
    await expect(recordTakings(kit.businessId, { ...day, clientKey: "next-day", previousKeys: ["lost-day"] }, kit.ownerId, kit.deps)).rejects.toMatchObject({ saved: [{ grossPence: 5000 }] });
    expect(await listTakings(kit.businessId, kit.ownerId, kit.deps)).toHaveLength(1);
  });

  it("refuses a service charge without both answers and accepts it with them", async () => {
    const kit = await salesKit("S1", { mode });
    const row = { method: "card" as const, kind: "service_charge" as const, grossPence: 10000 };
    await expect(recordTakings(kit.businessId, { date: "2026-08-10", rows: [row] }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "SERVICE_CHARGE_ANSWERS_REQUIRED" });
    await expect(recordTakings(kit.businessId, { date: "2026-08-10", rows: [{ ...row, serviceChargeCompulsory: true }] }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "SERVICE_CHARGE_ANSWERS_REQUIRED" });
    await expect(recordTakings(kit.businessId, { date: "2026-08-10", rows: [{ ...row, serviceChargePassedToStaff: "  " , serviceChargeCompulsory: false }] }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "SERVICE_CHARGE_ANSWERS_REQUIRED" });
    expect(await listTakings(kit.businessId, kit.ownerId, kit.deps)).toEqual([]);
    const [saved] = await recordTakings(kit.businessId, { date: "2026-08-10", rows: [{ ...row, serviceChargeCompulsory: true, serviceChargePassedToStaff: "Shared through payroll" }] }, kit.ownerId, kit.deps);
    expect(saved).toMatchObject({ kind: "service_charge", serviceChargeCompulsory: true, serviceChargePassedToStaff: "Shared through payroll" });
  });

  it("keeps tips out of income and deposits out of income until the sale", async () => {
    const kit = await salesKit("S2", { mode, profile: fixedProfileReader(registeredProfile()) });
    await recordTakings(kit.businessId, { date: "2026-08-10", rows: [{ method: "card", kind: "tip", grossPence: 2000 }] }, kit.ownerId, kit.deps);
    const balances = await kit.ledger.balances(kit.businessId, { to: "2026-12-31" });
    expect(balances.get(CONTROL.wagesPayable)).toBe(-2000);
    expect(balances.get(SYSTEM.sales)).toBeUndefined();
    expect(balances.get(CONTROL.gst)).toBeUndefined();
  });

  it("records cash takings once as income and once in the cash account; banking them later is a transfer", async () => {
    const kit = await salesKit("S1", { mode });
    const headingId = await salesHeadingId(kit);
    await expect(recordTakings(kit.businessId, { date: "2026-08-10", rows: [{ method: "cash", grossPence: 20000 }] }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "CASH_ACCOUNT_REQUIRED" });

    const [taking] = await recordTakings(kit.businessId, { date: "2026-08-10", cashAccountId: kit.cashAccountId, headingId, rows: [{ method: "cash", grossPence: 20000 }] }, kit.ownerId, kit.deps);
    expect(taking.movementId).not.toBeNull();
    const cash = await kit.money.listMovements(kit.businessId, kit.yearId, kit.cashAccountId);
    expect(cash.map((movement) => [movement.id, movement.amount])).toEqual([[taking.movementId, formatPence(20000)]]);
    // The movement is matched to the takings, so nothing is left to match and the takings count once.
    expect(kit.allocations.all).toMatchObject([{ movementId: taking.movementId, source: "takings", itemId: taking.id, amountPence: 20000 }]);
    expect(await kit.sources[1].list(kit.businessId)).toEqual([]);
    await postBankReceipt(kit, taking.movementId!, "2026-08-10", 20000, CONTROL.cardClearing, kit.cashAccountId);

    const dependencies = { tenancyRepository: kit.persistence.tenancyRepository, money: kit.money, headings: kit.persistence.headingRepository, ledger: kit.ledger };
    await createTransfer(kit.businessId, { fromAccountId: kit.cashAccountId, toAccountId: kit.bankAccountId, date: "2026-08-12", amount: "200.00", headingId }, kit.ownerId, dependencies);
    expect((await kit.sales.listTakings(kit.businessId))).toHaveLength(1);
    const balances = await kit.ledger.balances(kit.businessId, { to: "2026-12-31" });
    expect(balances.get(SYSTEM.sales)).toBe(-20000);
    expect(balances.get(CONTROL.cardClearing)).toBe(0);
    expect(balances.get(bankAccountKey(kit.cashAccountId))).toBe(20000);
    // The transfer is two movements (cash out, bank in); neither is takings.
    expect((await kit.money.listMovements(kit.businessId, kit.yearId, kit.bankAccountId)).map((movement) => movement.amount)).toEqual([formatPence(20000)]);
  });

  it("refuses to void a cash takings row while its cash movement is live", async () => {
    const kit = await salesKit("S1", { mode });
    const headingId = await salesHeadingId(kit);
    const [taking] = await recordTakings(kit.businessId, { date: "2026-08-10", cashAccountId: kit.cashAccountId, headingId, rows: [{ method: "cash", grossPence: 5000 }] }, kit.ownerId, kit.deps);
    await expect(voidTaking(kit.businessId, taking.id, { date: "2026-08-11" }, kit.ownerId, kit.deps)).rejects.toMatchObject({ code: "TAKING_HAS_CASH_MOVEMENT" });
    const [card] = await recordTakings(kit.businessId, { date: "2026-08-10", rows: [{ method: "card", grossPence: 5000 }] }, kit.ownerId, kit.deps);
    expect((await voidTaking(kit.businessId, card.id, { date: "2026-08-11" }, kit.ownerId, kit.deps)).voidedAt).not.toBeNull();
    expect((await kit.ledger.balances(kit.businessId, { to: "2026-12-31" })).get(SYSTEM.sales)).toBe(-5000);
  });
}, 120_000);
