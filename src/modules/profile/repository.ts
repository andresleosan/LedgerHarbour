import type { Database } from "../../db/client";
import { notBuiltYet } from "../shared/not-built-yet";

/** Stub created by Task 0: the owner of `profile` replaces this interface and both factories. */
export interface ProfileRepository {
  // Filled by the owning task.
  readonly slot?: never;
}

export function createMemoryProfileRepository(): ProfileRepository {
  return notBuiltYet<ProfileRepository>("profileRepository");
}

export function createPostgresProfileRepository(database: Database): ProfileRepository {
  void database;
  return notBuiltYet<ProfileRepository>("profileRepository");
}
