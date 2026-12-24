import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { defaultLocale, messages, type SupportedLocale } from "@/i18n/config";
import { getCurrentIdentity } from "@/modules/auth/session";
import Capabilities from "@/ui/landing/Capabilities";
import Flow from "@/ui/landing/Flow";
import Hero from "@/ui/landing/Hero";
import LanguageSwitcher from "@/ui/LanguageSwitcher";
import { ButtonLink } from "@/ui/primitives";

import styles from "./page.module.css";

type HomeProps = {
  searchParams?: Promise<{ locale?: string }>;
};

function resolveLocale(value: string | undefined): SupportedLocale {
  return value === "es" ? "es" : defaultLocale;
}

function localizedPath(path: string, locale: SupportedLocale): string {
  return `${path}${path.includes("?") ? "&" : "?"}locale=${locale}`;
}

function localizedSection(section: string, locale: SupportedLocale): string {
  return `/?locale=${locale}#${section}`;
}

export async function generateMetadata({ searchParams }: HomeProps): Promise<Metadata> {
  const params = await searchParams;
  const copy = messages[resolveLocale(params?.locale)].landing;
  return { title: `${copy.heroTitle} · LedgerHarbour` };
}

export default async function Home({ searchParams }: HomeProps) {
  const params = await searchParams;
  const locale = resolveLocale(params?.locale);
  // Whoever is already in goes to their business: this page has nothing for them.
  if (await getCurrentIdentity().catch(() => null)) redirect(localizedPath("/auth/continue", locale));
  const copy = messages[locale].landing;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={`${styles.inner} ${styles.headerInner}`}>
          <a className={styles.brand} href={localizedPath("/", locale)} aria-label={copy.homeLabel}>
            <img className={styles.brandLogo} src="/brand/ledgerharbour-logo-360.png" alt="LedgerHarbour" width={60} height={40} />
          </a>
          <nav className={styles.nav} aria-label={copy.navLabel}>
            <a className={styles.navLink} href={localizedSection("flujo", locale)}>{copy.nav.howItWorks}</a>
            <a className={styles.navLink} href={localizedSection("capacidades", locale)}>{copy.nav.capabilities}</a>
          </nav>
          <div className={styles.tools}>
            <LanguageSwitcher locale={locale} labels={{ ariaLabel: copy.languageLabel, english: "English", spanish: "Español" }} />
            <ButtonLink href={localizedPath("/login", locale)} variant="secondary">{copy.nav.enter}</ButtonLink>
          </div>
        </div>
      </header>

      <main id="main" className={styles.main}>
        <Hero copy={copy} locale={locale} />
        <Flow copy={copy} locale={locale} />
        <Capabilities copy={copy} locale={locale} />

        <section className={styles.closing} aria-labelledby="closing-title">
          <div className={`${styles.inner} ${styles.closingInner}`}>
            <h2 id="closing-title" className={styles.statement}>{copy.localNote}</h2>
            <div className={`lh-actions ${styles.closingActions}`}>
              <ButtonLink href={localizedPath("/login", locale)} variant="primary">{copy.primaryAction}</ButtonLink>
              <ButtonLink href={localizedPath("/register", locale)} variant="secondary">{copy.secondaryAction}</ButtonLink>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={`${styles.inner} ${styles.footerInner}`}>
          <img className={styles.footerLogo} src="/brand/ledgerharbour-logo-360.png" alt="LedgerHarbour" width={96} height={64} />
          <p className={styles.footerText}>{copy.footerDescription}</p>
        </div>
      </footer>
    </div>
  );
}
