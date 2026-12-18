import { and, eq } from "drizzle-orm";

import type { Database } from "../../db/client";
import { moneyAccounts } from "../../db/schema";
import { databaseForOperation } from "../../db/transaction-scope";
import { decryptIdentifier, maskIdentifier } from "../security/identifier-crypto";
import type { BusinessId } from "../tenancy/types";

/**
 * LH-080: the bank's name and the account number or IBAN of a money account, kept apart from the account itself so
 * that no screen that lists accounts can send the encrypted number by mistake. Only the mask leaves the server.
 */
export interface AccountBankDetails {
  accountId: string;
  bankName: string | null;
  /** identifier-crypto; null when the account has no number recorded. */
  accountNumberEncrypted: string | null;
}

/** The mask a screen shows ("***********821"); null when the account has no number or it cannot be read. */
export function maskedAccountNumber(encrypted: string | null): string | null {
  if (!encrypted) return null;
  try {
    return maskIdentifier(decryptIdentifier(encrypted));
  } catch {
    return null;
  }
}

export interface AccountDetailsRepository {
  /** The accounts of the business that have bank details. */
  list(businessId: BusinessId): Promise<AccountBankDetails[]>;
  /** Fails when the account is not the business's. */
  set(businessId: BusinessId, details: AccountBankDetails): Promise<void>;
}

export function createMemoryAccountDetailsRepository(): AccountDetailsRepository {
  const details = new Map<string, AccountBankDetails & { businessId: BusinessId }>();
  return {
    async list(businessId) {
      return [...details.values()].filter((entry) => entry.businessId === businessId).map(({ accountId, bankName, accountNumberEncrypted }) => ({ accountId, bankName, accountNumberEncrypted }));
    },
    async set(businessId, entry) {
      details.set(`${businessId}|${entry.accountId}`, { ...entry, businessId });
    },
  };
}

export function createPostgresAccountDetailsRepository(database: Database): AccountDetailsRepository {
  const db = () => databaseForOperation(database);
  return {
    async list(businessId) {
      const rows = await db().select({ accountId: moneyAccounts.id, bankName: moneyAccounts.bankName, accountNumberEncrypted: moneyAccounts.accountNumberEncrypted })
        .from(moneyAccounts).where(eq(moneyAccounts.businessId, businessId));
      return rows.filter((row) => row.bankName !== null || row.accountNumberEncrypted !== null);
    },
    async set(businessId, entry) {
      const rows = await db().update(moneyAccounts).set({ bankName: entry.bankName, accountNumberEncrypted: entry.accountNumberEncrypted })
        .where(and(eq(moneyAccounts.id, entry.accountId), eq(moneyAccounts.businessId, businessId))).returning({ id: moneyAccounts.id });
      if (rows.length !== 1) throw new Error("money account not found");
    },
  };
}
