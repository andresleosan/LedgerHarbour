import { createHash } from "node:crypto";

/**
 * A client-generated key that makes a create safe to repeat (NFR-1). The page makes one per user action and sends it as
 * `clientKey`; the record is stored with it under a unique (business_id, client_key) pair, and a second request with the same
 * key returns the stored record instead of making another. Letters, digits and `._:-` only: `/` is kept for `takingKey`.
 */
export const CLIENT_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/;

export function isClientKey(value: unknown): value is string {
  return typeof value === "string" && CLIENT_KEY_PATTERN.test(value);
}

/** The key of row `index` of one request that stores several rows. */
export const takingKey = (key: string, index: number): string => `${key}/${index}`;

/** True for the first number of a stored takings key: "<key>/<index>" belongs to `key`. */
export const belongsToKey = (stored: string | null | undefined, key: string): boolean => typeof stored === "string" && stored.startsWith(`${key}/`);

/** An id derived from the business and the key, so work done before the record is stored (a ledger entry) repeats as the same work. */
export function idFromClientKey(businessId: string, key: string): string {
  const hex = createHash("sha256").update(`${businessId}:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Keys of earlier tries of the same form whose answer never arrived, sent with a new one as `previousKeys`. */
export const MAX_PREVIOUS_KEYS = 10;

/** One of those earlier tries did get through: nothing is made until the person says that this is another one. */
export class AlreadySavedError extends Error {
  readonly name = "AlreadySavedError";
  constructor(readonly saved: unknown) {
    super("ALREADY_SAVED");
  }
}

/** Refuses the create when an earlier try of the form was stored after all. `find` gives nothing for a record since voided. */
export async function refuseSavedBefore(previousKeys: readonly string[] | undefined, find: (key: string) => Promise<unknown>): Promise<void> {
  for (const key of previousKeys ?? []) {
    const saved = isClientKey(key) ? await find(key) : null;
    if (saved) throw new AlreadySavedError(saved);
  }
}

/** What a memory repository throws where PostgreSQL would refuse a second row with the same key (23505). */
export class DuplicateClientKeyError extends Error {
  readonly name = "DuplicateClientKeyError";
  readonly code = "23505";
  constructor() {
    super("a record with this client key already exists");
  }
}

/** A unique violation from PostgreSQL (directly or wrapped by the driver) or from a memory repository. */
export function isDuplicateKey(error: unknown): boolean {
  for (let current: unknown = error, depth = 0; current && depth < 5; depth += 1) {
    if (current instanceof DuplicateClientKeyError) return true;
    if (typeof current === "object" && (current as { code?: unknown }).code === "23505") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Runs `create`; when it loses a race to an earlier request with the same key (a double click, two tabs), returns the record that
 * request stored. Anything else is thrown again.
 */
export async function createOnce<T>(find: () => Promise<T | null>, create: () => Promise<T>): Promise<T> {
  try {
    return await create();
  } catch (error) {
    if (isDuplicateKey(error)) {
      const stored = await find();
      if (stored) return stored;
    }
    throw error;
  }
}
