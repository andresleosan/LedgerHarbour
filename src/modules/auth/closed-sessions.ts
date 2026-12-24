import { createHash } from "node:crypto";

import { sharedMemory } from "../shared/shared-memory";
import { FIREBASE_SESSION_MAX_AGE } from "./firebase-session";

/**
 * The sessions closed with «Sign out», until they would have run out by themselves. A Firebase session cookie stays good for five
 * days after the browser forgets it, so a copy of it would still open the account. Only its SHA-256 is kept, in this process:
 * a restart forgets the list. Closing every device of a person is another thing (`revokeRefreshTokens`), and is not done here.
 */
const MAX_CLOSED = 50_000;
const closed = () => sharedMemory("closedSessions", () => new Map<string, number>());
const hashOf = (cookie: string) => createHash("sha256").update(cookie, "utf8").digest("hex");

export function closeSession(cookie: string, now = Date.now()): void {
  const list = closed();
  for (const [hash, until] of list) {
    // Kept in the order they were closed: the first that is still running ends the clean-up.
    if (until > now && list.size < MAX_CLOSED) break;
    list.delete(hash);
  }
  list.set(hashOf(cookie), now + FIREBASE_SESSION_MAX_AGE * 1000);
}

/** A session just given out is open, whatever was closed before. */
export function openSession(cookie: string): void {
  closed().delete(hashOf(cookie));
}

export function isSessionClosed(cookie: string, now = Date.now()): boolean {
  return (closed().get(hashOf(cookie)) ?? 0) > now;
}
