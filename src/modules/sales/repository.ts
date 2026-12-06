import type { Database } from "../../db/client";
import { notBuiltYet } from "../shared/not-built-yet";

/** Stub created by Task 0: the owner of `sales` replaces this interface and both factories. */
export interface SalesRepository {
  // Filled by the owning task.
  readonly slot?: never;
}

export function createMemorySalesRepository(): SalesRepository {
  return notBuiltYet<SalesRepository>("salesRepository");
}

export function createPostgresSalesRepository(database: Database): SalesRepository {
  void database;
  return notBuiltYet<SalesRepository>("salesRepository");
}
