"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { messages } from "@/i18n/config";
import LanguageSwitcher from "@/ui/LanguageSwitcher";
import OnboardingSignOut from "@/ui/OnboardingSignOut";
import { useUrlLocale } from "@/ui/useUrlLocale";
import styles from "./entry.module.css";

interface EntryShellProps {
  layout: "auth" | "flow"; // auth: login and register. flow: the onboarding pages
  accountEmail?: string;   // flow only: the signed-in address
  showSignOut?: boolean;   // flow only
  aside?: ReactNode;       // auth only: what the dark panel says under the logo, from 900 px
  children: ReactNode;
}

/** The frame of every page that has no app shell: login, register and the onboarding pages. */
export default function EntryShell({ layout, accountEmail, showSignOut, aside, children }: EntryShellProps) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale];
  const isAuth = layout === "auth";

  return (
    <div className={`${styles.root} ${isAuth ? styles.auth : styles.flow}`}>
      {isAuth ? (
        <aside className={`${styles.panel} lh-on-dark`}>
          <Link className={styles.panelLogo} href={hrefFor("/")} aria-label={copy.auth.login.homeLabel}>
            <img src="/brand/ledgerharbour-logo-360.png" alt="LedgerHarbour" width={180} height={120} />
          </Link>
          {aside}
        </aside>
      ) : null}
      <div className={styles.column}>
        <header className={styles.header}>
          <Link className={styles.logo} href={hrefFor("/")} aria-label={copy.auth.login.homeLabel}>
            <img src="/brand/ledgerharbour-logo-360.png" alt="LedgerHarbour" width={108} height={72} />
          </Link>
          {!isAuth && accountEmail ? <p className={styles.account}>{accountEmail}</p> : null}
          <div className={styles.language}><LanguageSwitcher locale={locale} compact /></div>
          {!isAuth && showSignOut ? (
            <div className={styles.signOut}><OnboardingSignOut label={copy.onboarding.signOut} /></div>
          ) : null}
        </header>
        <main id="main" className={styles.main}>{children}</main>
      </div>
    </div>
  );
}
