import type { Account, AccountKey } from "./contract";
import { standardChart } from "./standard-chart";

/** An account row as stored: the contract's `Account` plus the flags the chart screen needs. */
export interface StoredAccount extends Account {
  isSystem: boolean;
  isActive: boolean;
  sortOrder: number;
}

export const BANK_PREFIX = "bank:";

/** Every standard account of every legal form, by key. A company-only account is listed once. */
const STANDARD_BY_KEY: ReadonlyMap<AccountKey, Account> = new Map(
  [...standardChart("sole_trader"), ...standardChart("company")].map((account) => [account.key, account]),
);

export function standardAccount(key: AccountKey): Account | undefined {
  return STANDARD_BY_KEY.get(key);
}

export function toStored(account: Account, sortOrder: number, isSystem = true): StoredAccount {
  return { ...account, isSystem, isActive: true, sortOrder };
}

/** The standard chart of a legal form as stored rows, in the chart's own order. */
export function standardRows(legalForm: "sole_trader" | "company" | "partnership"): StoredAccount[] {
  return standardChart(legalForm).map((account, index) => toStored(account, (index + 1) * 10));
}

/** The row of a money account's ledger account: bank and cash alike are current assets. */
export function bankAccountRow(moneyAccountId: string, name: string): StoredAccount {
  return toStored(
    {
      key: `${BANK_PREFIX}${moneyAccountId}`,
      name,
      type: "asset",
      reportLine: "assets.current",
      selfEmploymentField: null,
      defaultGstTreatment: "outside_scope",
      taxTreatment: "allowable",
      parentKey: null,
    },
    0,
  );
}

/** Rows so that a parent always comes before its children (the parent foreign key is checked on insert). */
export function parentsFirst<T extends { key: AccountKey; parentKey: AccountKey | null }>(rows: readonly T[]): T[] {
  const present = new Set(rows.map((row) => row.key));
  const placed = new Set<AccountKey>();
  const ordered: T[] = [];
  const place = (row: T): void => {
    if (placed.has(row.key)) return;
    const parent = row.parentKey ? rows.find((candidate) => candidate.key === row.parentKey) : undefined;
    if (parent && present.has(parent.key)) place(parent);
    placed.add(row.key);
    ordered.push(row);
  };
  rows.forEach(place);
  return ordered;
}
