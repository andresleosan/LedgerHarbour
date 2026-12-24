"use client";

import { useEffect, useRef, useState } from "react";

// The tab's own storage: gone when the tab closes. A private window may refuse it, and then nothing is kept.
function read<T>(key: string | undefined): T | null {
  if (!key || typeof window === "undefined") return null;
  try { return JSON.parse(window.sessionStorage.getItem(key) ?? "null") as T | null; } catch { return null; }
}
function write(key: string | undefined, value: unknown): void {
  if (!key) return;
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch { /* private window, or no room */ }
}

/**
 * What was being typed in a form, kept while the tab is open: a reload, another tab of the page or the phone's Back must
 * not throw it away. Read once, when the form is made; `typed` is null while the form holds nothing worth keeping, which
 * is also what empties it after a save. Never for official numbers or anything else the page should not leave behind.
 *
 * The form has to wait for the browser (`useMounted`): on the server there is nothing to read.
 */
export function readDraft<T>(key: string): T | null {
  return read<T>(`lh-draft:${key}`);
}
export function writeDraft(key: string, typed: unknown): void {
  write(`lh-draft:${key}`, typed);
}
export function useKeepDraft(key: string, typed: unknown): void {
  const text = JSON.stringify(typed);
  useEffect(() => { writeDraft(key, JSON.parse(text)); }, [key, text]);
}

export interface SendKey {
  /** The key for this request: the same one while the same thing is sent again, another as soon as it says something else. */
  of(body: unknown): string;
  /** It was saved: the next one is new, even with the same words. */
  done(): void;
}

/**
 * A save whose answer is lost is sent again, and must not make a second record. The server knows a repeated request by
 * its `clientKey`. The key belongs to what is sent, not to the form: corrected after a failure, it is another record.
 * With `storageKey` the key also outlives a reload.
 */
export function useSendKey(storageKey?: string): SendKey {
  const stored = storageKey ? `lh-sent:${storageKey}` : undefined;
  const last = useRef<{ body: string; key: string } | null>(null);
  const [api] = useState<SendKey>(() => ({
    of(body) {
      const text = JSON.stringify(body);
      last.current ??= read(stored);
      if (last.current?.body !== text) last.current = { body: text, key: crypto.randomUUID() };
      write(stored, last.current);
      return last.current.key;
    },
    done() {
      last.current = null;
      write(stored, null);
    },
  }));
  return api;
}
