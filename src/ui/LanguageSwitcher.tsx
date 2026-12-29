"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import { rememberLanguage } from "@/i18n/language-cookie";

interface LanguageSwitcherProps {
  locale: "en" | "es";
  labels?: {
    ariaLabel: string;
    english: string;
    spanish: string;
  };
  /** «EN» and «ES» in sight; the whole name is still read out. */
  compact?: boolean;
}

export default function LanguageSwitcher({ locale, labels, compact }: LanguageSwitcherProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const hrefFor = (candidate: "en" | "es") => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.set("locale", candidate);
    return `${pathname}?${params.toString()}`;
  };

  const english = labels?.english ?? "English";
  const spanish = labels?.spanish ?? "Español";

  return (
    <nav className="language-switcher" aria-label={labels?.ariaLabel ?? messages[locale].ui.shell.language}>
      <Link href={hrefFor("en")} onClick={() => rememberLanguage("en")} lang="en" aria-label={compact ? english : undefined} aria-current={locale === "en" ? "page" : undefined}>
        {compact ? "EN" : english}
      </Link>
      <Link href={hrefFor("es")} onClick={() => rememberLanguage("es")} lang="es" aria-label={compact ? spanish : undefined} aria-current={locale === "es" ? "page" : undefined}>
        {compact ? "ES" : spanish}
      </Link>
    </nav>
  );
}
