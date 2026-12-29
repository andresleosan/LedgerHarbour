"use client";

import { useSyncExternalStore } from "react";

// A narrow screen counts too: a phone that reports a mouse must not lose its camera button.
const QUERY = "(any-pointer: coarse), (max-width: 899.98px)";

function subscribe(onChange: () => void): () => void {
  const list = window.matchMedia(QUERY);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

/** True on a touch or phone-sized screen, where there is a camera to take the photo with. The server snapshot is true: the first paint is the phone's. */
export function useTouch(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => true);
}
