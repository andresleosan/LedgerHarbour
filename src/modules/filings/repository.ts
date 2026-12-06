import type { Database } from "../../db/client";
import { notBuiltYet } from "../shared/not-built-yet";

/** Stub created by Task 0: the owner of `filings` replaces this interface and both factories. */
export interface FilingRepository {
  // Filled by the owning task.
  readonly slot?: never;
}

export function createMemoryFilingRepository(): FilingRepository {
  return notBuiltYet<FilingRepository>("filingsRepository");
}

export function createPostgresFilingRepository(database: Database): FilingRepository {
  void database;
  return notBuiltYet<FilingRepository>("filingsRepository");
}
