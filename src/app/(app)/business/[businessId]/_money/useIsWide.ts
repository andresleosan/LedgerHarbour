"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(min-width: 900px)";

function subscribe(onChange: () => void): () => void {
  const list = window.matchMedia(QUERY);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

/** True from 900 px (plan 00's phone breakpoint). The server snapshot is false, so the first paint is the phone layout. */
export function useIsWide(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
