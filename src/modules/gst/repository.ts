import type { Database } from "../../db/client";
import { notBuiltYet } from "../shared/not-built-yet";

/** Stub created by Task 0: the owner of `gst` replaces this interface and both factories. */
export interface GstRepository {
  // Filled by the owning task.
  readonly slot?: never;
}

export function createMemoryGstRepository(): GstRepository {
  return notBuiltYet<GstRepository>("gstRepository");
}

export function createPostgresGstRepository(database: Database): GstRepository {
  void database;
  return notBuiltYet<GstRepository>("gstRepository");
}
