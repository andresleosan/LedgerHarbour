import type { Database } from "../../db/client";
import { notBuiltYet } from "../shared/not-built-yet";

/** Stub created by Task 0: the owner of `bank` replaces this interface and both factories. */
export interface BankRepository {
  // Filled by the owning task.
  readonly slot?: never;
}

export function createMemoryBankRepository(): BankRepository {
  return notBuiltYet<BankRepository>("bankRepository");
}

export function createPostgresBankRepository(database: Database): BankRepository {
  void database;
  return notBuiltYet<BankRepository>("bankRepository");
}
