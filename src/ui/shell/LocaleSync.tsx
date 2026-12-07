"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";

import { resolveLocale } from "@/i18n/locale";

/** A client navigation does not re-render the root layout, so <html lang> is kept in step with ?locale= here. */
export default function LocaleSync() {
  const locale = resolveLocale(useSearchParams()?.get("locale"));
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return null;
}
