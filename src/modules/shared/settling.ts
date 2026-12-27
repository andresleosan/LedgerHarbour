import { AsyncLocalStorage } from "node:async_hooks";

import { sql } from "drizzle-orm";

import type { Database } from "../../db/client";
import { databaseForOperation, transactionWithDatabase } from "../../db/transaction-scope";
import type { BusinessId } from "../tenancy/types";
import { sharedMemory } from "./shared-memory";

/**
 * What a business settles (matching bank lines to what is owed, crediting, voiding, writing off) goes one at a time: each looks at
 * what is still owed only once the one before has saved, so two people cannot take the same pounds twice. So does what the books
 * enter of it afterwards (../ledger/ledger-posting.ts). Inside, whoever asks again goes straight on. Always taken in this order: money's transaction and its years, this turn, then the invoices' and
 * tenancy's transactions.
 */
export type Settling = <T>(businessId: BusinessId, operation: () => Promise<T>) => Promise<T>;

/** One transaction that holds the business's turn until it commits. */
export const settlingInDatabase = (database: Database): Settling => (businessId, operation) => transactionWithDatabase(database, async () => {
  await databaseForOperation(database).execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`settling:${businessId}`}, 0))`);
  return operation();
});

const memory = () => sharedMemory("settling", () => ({ turns: new Map<string, Promise<void>>(), holding: new AsyncLocalStorage<string>() }));

/** The same for the memory repositories, within this process; `transaction` is the repository's own. */
export const settlingInMemory = (transaction: <T>(operation: () => Promise<T>) => Promise<T>): Settling => async (businessId, operation) => {
  const { turns, holding } = memory();
  if (holding.getStore() === businessId) return transaction(operation);
  const before = turns.get(businessId);
  let done!: () => void;
  const mine = new Promise<void>((resolve) => { done = resolve; });
  turns.set(businessId, mine);
  try {
    await before;
    return await holding.run(businessId, () => transaction(operation));
  } finally {
    done();
    if (turns.get(businessId) === mine) turns.delete(businessId);
  }
};
