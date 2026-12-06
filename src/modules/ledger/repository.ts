import type { Database } from "../../db/client";
import { notBuiltYet } from "../shared/not-built-yet";

/** Stub created by Task 0: the owner of `ledger` replaces this interface and both factories. */
export interface LedgerRepository {
  // Filled by the owning task.
  readonly slot?: never;
}

export function createMemoryLedgerRepository(): LedgerRepository {
  return notBuiltYet<LedgerRepository>("ledgerRepository");
}

export function createPostgresLedgerRepository(database: Database): LedgerRepository {
  void database;
  return notBuiltYet<LedgerRepository>("ledgerRepository");
}
