import type { Database } from "../../db/client";
import { notBuiltYet } from "../shared/not-built-yet";

/** Stub created by Task 0: the owner of `yearend` replaces this interface and both factories. */
export interface YearEndRepository {
  // Filled by the owning task.
  readonly slot?: never;
}

export function createMemoryYearEndRepository(): YearEndRepository {
  return notBuiltYet<YearEndRepository>("yearendRepository");
}

export function createPostgresYearEndRepository(database: Database): YearEndRepository {
  void database;
  return notBuiltYet<YearEndRepository>("yearendRepository");
}
