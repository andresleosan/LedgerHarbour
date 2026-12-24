import { stopPendingCount } from "./pending-count";

/** Everything the app keeps in the tab: what was being typed, keys of what was sent, papers on their way, answers not saved yet. */
const OURS = /^lh[-:]/;
const OWNER = "lh-owner";

/** The person leaves: nothing they typed stays for whoever uses this tab next. The papers' list listens to the same event. */
export function forgetTab(): void {
  stopPendingCount();
  try {
    for (const key of Object.keys(window.sessionStorage)) if (OURS.test(key)) window.sessionStorage.removeItem(key);
    // A business half set up is kept beyond the tab, with its name and what was answered.
    for (const key of Object.keys(window.localStorage)) if (key.startsWith("lh-setup:")) window.localStorage.removeItem(key);
  } catch { /* private window: nothing was kept */ }
}

/**
 * Says whose tab this is. A session that ended by itself never went through «Sign out»: when somebody else signs in, what
 * the first one left goes before any form reads it. The same person finds it where it was.
 */
export function claimTab(userId: string): void {
  if (typeof window === "undefined") return;
  try {
    const before = window.sessionStorage.getItem(OWNER);
    if (before === userId) return;
    if (before !== null) forgetTab();
    window.sessionStorage.setItem(OWNER, userId);
  } catch { /* private window: nothing is kept */ }
}
