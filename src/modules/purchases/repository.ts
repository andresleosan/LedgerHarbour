import type { Database } from "../../db/client";
import { notBuiltYet } from "../shared/not-built-yet";

/** Stub created by Task 0: the owner of `purchases` replaces this interface and both factories. */
export interface PurchasesRepository {
  // Filled by the owning task.
  readonly slot?: never;
}

export function createMemoryPurchasesRepository(): PurchasesRepository {
  return notBuiltYet<PurchasesRepository>("purchasesRepository");
}

export function createPostgresPurchasesRepository(database: Database): PurchasesRepository {
  void database;
  return notBuiltYet<PurchasesRepository>("purchasesRepository");
}
