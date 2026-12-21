"use client";

import { useSearchParams } from "next/navigation";

import { messages, type SupportedLocale } from "@/i18n/config";
import { resolveLocale } from "@/i18n/locale";

export type CaptureText = (typeof messages)["en"]["capture"];

/** The active locale (the `?locale=` query, as everywhere in the app) and the `capture` texts (LH-082) for it. */
export function useCaptureText(): { locale: SupportedLocale; capture: CaptureText } {
  const locale = resolveLocale(useSearchParams()?.get("locale"));
  return { locale, capture: messages[locale].capture };
}

/** Puts values into a "{name}" template; unknown names stay as they are. */
export function fillText(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}
