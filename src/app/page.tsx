import type { Metadata } from "next";

import { defaultLocale, messages, type SupportedLocale } from "@/i18n/config";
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
  const copy = messages[locale].landing;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={`${styles.inner} ${styles.headerInner}`}>
          <a className={styles.brand} href={localizedPath("/", locale)} aria-label={copy.homeLabel}>
            <img className={styles.brandLogo} src="/brand/ledgerharbour-logo.png" alt="LedgerHarbour" width={60} height={40} />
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
        <section className={`${styles.inner} ${styles.hero}`} aria-labelledby="hero-title">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>{copy.eyebrow}</p>
            <h1 id="hero-title" className={styles.title}>{copy.heroTitle}</h1>
            <p className={styles.heroDescription}>{copy.heroDescription}</p>
            <div className="lh-actions">
              <ButtonLink href={localizedPath("/login", locale)} variant="primary">{copy.primaryAction}</ButtonLink>
              <ButtonLink href={localizedPath("/register", locale)} variant="secondary">{copy.secondaryAction}</ButtonLink>
            </div>
            <p className={styles.localNote}>{copy.localNote}</p>
          </div>

          <div className={styles.flowColumn} id="flujo" aria-labelledby="flow-title" role="group">
            <h2 id="flow-title" className={styles.sectionTitle}>{copy.flowHeading}</h2>
            <p className={styles.sectionText}>{copy.flowDescription}</p>
            <div className={styles.controlCard} role="group" aria-label={copy.flowAriaLabel}>
              <div className={styles.cardHeader}>
                <span>{copy.flowTitle}</span>
                <span className={styles.cardStatus}>{copy.active}</span>
              </div>
              <ol className={styles.flow}>
                <li className={styles.flowStep}>
                  <span className={styles.flowIndex}>01</span>
                  <div>
                    <strong>{copy.received}</strong>
                    <small>{copy.receivedFile}</small>
                  </div>
                  <span className={`${styles.chip} ${styles.chipDone}`}><span aria-hidden="true">OK</span><span className="sr-only">{copy.completed}</span></span>
                </li>
                <li className={`${styles.flowStep} ${styles.highlightedStep}`}>
                  <span className={styles.flowIndex}>02</span>
                  <div>
                    <strong>{copy.ocrProposes}</strong>
                    <small>{copy.ocrDetails}</small>
                  </div>
                  <span className={`${styles.chip} ${styles.chipRead}`}>{copy.readChip}</span>
                </li>
                <li className={styles.flowStep}>
                  <span className={styles.flowIndex}>03</span>
                  <div>
                    <strong>{copy.readyToReview}</strong>
                    <small>{copy.pendingDecision}</small>
                  </div>
                  <span className={`${styles.chip} ${styles.chipPending}`}>1</span>
                </li>
              </ol>
              <div className={styles.cardFooter}>
                <span>{copy.activeBusiness}</span>
                <strong>{copy.businessName}</strong>
              </div>
            </div>
          </div>
        </section>

        <section className={styles.capabilities} id="capacidades" aria-labelledby="capabilities-title">
          <div className={styles.inner}>
            <h2 id="capabilities-title" className={styles.sectionTitle}>{copy.capabilitiesHeading}</h2>
            <div className={styles.capabilityList}>
              {copy.capabilities.map((capability) => (
                <article className={styles.capability} key={capability.title}>
                  <h3>{capability.title}</h3>
                  <p>{capability.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={`${styles.inner} ${styles.footerInner}`}>
          <img className={styles.footerLogo} src="/brand/ledgerharbour-logo.png" alt="LedgerHarbour" width={96} height={64} />
          <p>{copy.footerDescription}</p>
        </div>
      </footer>
    </div>
  );
}
