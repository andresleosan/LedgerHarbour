"use client";

import { useSearchParams } from "next/navigation";

import { messages, type SupportedLocale } from "@/i18n/config";
import { resolveLocale } from "@/i18n/locale";

/** The active locale (the `?locale=` query, as everywhere in the app) and the shared `ui` texts for it. */
export function useUiText(): { locale: SupportedLocale; ui: (typeof messages)["en"]["ui"] } {
  const locale = resolveLocale(useSearchParams()?.get("locale"));
  return { locale, ui: messages[locale].ui };
}
