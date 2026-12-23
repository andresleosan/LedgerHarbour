"use client";

import { useEffect, useState } from "react";

const CHANGED = "lh:pending-changed";
const SIGNING_OUT = "lh:signing-out";
const FOCUS_EVERY_MS = 15_000;

/** Tells the menu that something was reviewed without leaving the page, so its number is asked for again. */
export function pendingChanged(): void {
  window.dispatchEvent(new Event(CHANGED));
}

/** The session is about to end: the number is not asked for any more on this page. */
export function stopPendingCount(): void {
  window.dispatchEvent(new Event(SIGNING_OUT));
}

/** What waits in "To review", asked for once the page is on screen, on each page change and when the window is looked at again. */
export function usePendingCount(businessId: string | undefined, pathname: string): number | null {
  const [known, setKnown] = useState<{ businessId: string; total: number } | null>(null);

  useEffect(() => {
    if (!businessId) return undefined;
    let controller: AbortController | null = null;
    let askedAt = 0;
    const ask = async () => {
      controller?.abort();
      const current = controller = new AbortController();
      askedAt = Date.now();
      try {
        const response = await fetch(`/api/businesses/${businessId}/pending-count`, { cache: "no-store", signal: current.signal });
        const total = response.ok ? (await response.json() as { total?: unknown }).total : null;
        if (!current.signal.aborted) setKnown(typeof total === "number" ? { businessId, total } : null);
      } catch {
        if (!current.signal.aborted) setKnown(null);
      }
    };
    const onLook = () => { if (document.visibilityState === "visible" && Date.now() - askedAt > FOCUS_EVERY_MS) void ask(); };
    const onChanged = () => void ask();
    // After the page's own requests have left.
    const timer = setTimeout(() => void ask(), 300);
    window.addEventListener("focus", onLook);
    document.addEventListener("visibilitychange", onLook);
    window.addEventListener(CHANGED, onChanged);
    const stop = () => {
      clearTimeout(timer);
      controller?.abort();
      window.removeEventListener(SIGNING_OUT, stop);
      window.removeEventListener("focus", onLook);
      document.removeEventListener("visibilitychange", onLook);
      window.removeEventListener(CHANGED, onChanged);
    };
    window.addEventListener(SIGNING_OUT, stop);
    return stop;
  }, [businessId, pathname]);

  return known && known.businessId === businessId ? known.total : null;
}
