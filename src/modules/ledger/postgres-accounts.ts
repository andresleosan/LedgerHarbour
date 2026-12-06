import { randomUUID } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";

import type { Database } from "../../db/client";
import { accounts, moneyAccounts } from "../../db/schema";
import { BANK_PREFIX, bankAccountRow, parentsFirst, standardAccount, toStored, type StoredAccount } from "./account-seed";
import { LedgerError, type AccountKey } from "./contract";
import type { BusinessId } from "../tenancy/types";

export function mapAccountRow(row: typeof accounts.$inferSelect): StoredAccount {
  return {
    key: row.key,
    name: row.name,
    type: row.type as StoredAccount["type"],
    reportLine: row.reportLine,
    selfEmploymentField: row.selfEmploymentField,
    defaultGstTreatment: row.defaultGstTreatment as StoredAccount["defaultGstTreatment"],
    taxTreatment: row.taxTreatment as StoredAccount["taxTreatment"],
    parentKey: row.parentKey,
    isSystem: row.isSystem,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
  };
}

/** Inserts the rows the business lacks, parents first; an existing key is left exactly as it is. */
export async function insertAccountsIfMissing(db: Database, businessId: BusinessId, rows: readonly StoredAccount[]): Promise<void> {
  for (const row of parentsFirst(rows)) {
    await db.insert(accounts).values({
      id: randomUUID(),
      businessId,
      key: row.key,
      name: row.name,
      type: row.type,
      reportLine: row.reportLine,
      selfEmploymentField: row.selfEmploymentField,
      defaultGstTreatment: row.defaultGstTreatment,
      taxTreatment: row.taxTreatment,
      parentKey: row.parentKey,
      isSystem: row.isSystem,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
    }).onConflictDoNothing({ target: [accounts.businessId, accounts.key] });
  }
}

/**
 * Makes sure every key has a row, creating the standard accounts and the `bank:<id>` accounts on first use,
 * so a caller posting through the store never has to seed anything. A key that is neither raises `UNKNOWN_ACCOUNT`.
 */
export async function ensureAccountKeys(db: Database, businessId: BusinessId, keys: readonly AccountKey[]): Promise<void> {
  const wanted = [...new Set(keys)];
  if (wanted.length === 0) return;
  const existing = new Set((await db.select({ key: accounts.key }).from(accounts)
    .where(and(eq(accounts.businessId, businessId), inArray(accounts.key, wanted)))).map((row) => row.key));
  const missing = wanted.filter((key) => !existing.has(key));
  if (missing.length === 0) return;

  const rows: StoredAccount[] = [];
  for (const key of missing) {
    if (key.startsWith(BANK_PREFIX)) {
      const [money] = await db.select({ name: moneyAccounts.name }).from(moneyAccounts)
        .where(and(eq(moneyAccounts.businessId, businessId), eq(moneyAccounts.id, key.slice(BANK_PREFIX.length)))).limit(1);
      if (!money) throw new LedgerError("UNKNOWN_ACCOUNT");
      rows.push(bankAccountRow(key.slice(BANK_PREFIX.length), money.name));
      continue;
    }
    const standard = standardAccount(key);
    if (!standard) throw new LedgerError("UNKNOWN_ACCOUNT");
    rows.push(toStored(standard, 0));
    // A standard child needs its standard parent in the same insert.
    if (standard.parentKey && !existing.has(standard.parentKey)) {
      const parent = standardAccount(standard.parentKey);
      if (parent && !rows.some((row) => row.key === parent.key)) rows.push(toStored(parent, 0));
    }
  }
  await insertAccountsIfMissing(db, businessId, rows);
}
