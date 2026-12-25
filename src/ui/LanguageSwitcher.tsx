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
}

export default function LanguageSwitcher({ locale, labels }: LanguageSwitcherProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const hrefFor = (candidate: "en" | "es") => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.set("locale", candidate);
    return `${pathname}?${params.toString()}`;
  };

  return (
    <nav className="language-switcher" aria-label={labels?.ariaLabel ?? messages[locale].ui.shell.language}>
      <Link href={hrefFor("en")} onClick={() => rememberLanguage("en")} lang="en" aria-current={locale === "en" ? "page" : undefined}>
        {labels?.english ?? "English"}
      </Link>
      <Link href={hrefFor("es")} onClick={() => rememberLanguage("es")} lang="es" aria-current={locale === "es" ? "page" : undefined}>
        {labels?.spanish ?? "Español"}
      </Link>
    </nav>
  );
}
