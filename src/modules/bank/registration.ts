import { emptyRegistration, type Registration } from "../registry/contract";
import { createAllocationHandlers } from "./allocations";
import { createBankCloseChecks, createBankInboxSource, createStatementInboxSource } from "./checks";
import type { BankData } from "./context";
import { createLoanSource } from "./loans";

/** The runtime repositories, read when an event, check or inbox request arrives (the registry is loaded before any context exists). */
async function runtimeData(): Promise<BankData & { ledger: import("../ledger/contract").LedgerStore; readings: import("./reading-repository").StatementReadingRepository }> {
  const { getPersistenceContext } = await import("../persistence/repository-factory");
  const context = getPersistenceContext();
  return { bank: context.bankRepository, money: context.moneyRepository, ledger: context.ledgerStore, readings: context.statementReadingRepository };
}

export const registration: Registration = {
  ...emptyRegistration(),
  eventHandlers: [createAllocationHandlers(runtimeData)],
  openItemSources: [createLoanSource(runtimeData)],
  closeChecks: createBankCloseChecks(runtimeData),
  inboxSources: [createBankInboxSource(runtimeData), createStatementInboxSource(runtimeData)],
  navItems: [{ key: "bank", href: "/bank", labelKey: "bank.nav.bank", icon: "M3 9l9-5 9 5M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18", order: 30, visible: () => true }],
};
