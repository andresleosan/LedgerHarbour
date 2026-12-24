import { AsyncLocalStorage } from "node:async_hooks";

import type { Database } from "./client";

type DatabaseScope = {
  database: Database;
  transaction: Database;
};

const databaseScope = new AsyncLocalStorage<DatabaseScope>();

export function databaseForOperation(database: Database): Database {
  const scope = databaseScope.getStore();
  return scope?.database === database ? scope.transaction : database;
}

export function transactionWithDatabase<T>(database: Database, operation: () => Promise<T>): Promise<T> {
  if (databaseScope.getStore()?.database === database) return operation();
  return database.transaction((transaction) => databaseScope.run({ database, transaction }, operation));
}

/**
 * Asks now for something needed a little later, so two questions travel together. Inside a transaction, which has a single
 * connection, it is asked only when its answer is wanted. A failure is told there too, never before.
 */
export function askAhead<T>(question: () => Promise<T>): () => Promise<T> {
  if (databaseScope.getStore()) return question;
  const answer = (async () => question())();
  answer.catch(() => {});
  return () => answer;
}
