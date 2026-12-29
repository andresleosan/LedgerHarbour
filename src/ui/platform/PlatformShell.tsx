"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import type { AuthIdentity } from "@/modules/auth/auth-provider";
import type { FirebaseClientConfig } from "@/modules/auth/firebase-config";
import { signOutFirebase } from "@/modules/auth/sign-out";
import { messages } from "@/i18n/config";
import LanguageSwitcher from "@/ui/LanguageSwitcher";
import { Button } from "@/ui/primitives/Button";
import { ConfirmProvider } from "@/ui/primitives/ConfirmDialog";
import { ToastProvider } from "@/ui/primitives/Toast";
import { navHref } from "@/ui/shell/nav-model";
import { forgetTab } from "@/ui/shell/tab-memory";

interface PlatformShellProps {
  children: ReactNode;
  identity: AuthIdentity;
  locale: "en" | "es";
  firebaseConfig?: FirebaseClientConfig;
  signOutAction: () => Promise<never>;
}

export default function PlatformShell({ children, identity, locale, firebaseConfig, signOutAction }: PlatformShellProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeLocale = searchParams?.get("locale") === "es" ? "es" : locale;
  const copy = messages[activeLocale].platform;
  // Only the language follows the user from tab to tab.
  const hrefFor = (targetPath: string) => navHref(targetPath, activeLocale);

  return (
    <ToastProvider>
      <ConfirmProvider>
        <div className="platform-shell">
          <a className="lh-skip" href="#main">{messages[activeLocale].ui.shell.skipToContent}</a>
          <header className="platform-header">
            <Link className="platform-brand" href={hrefFor("/admin")} aria-label={copy.brand}>
              <span className="platform-brand-mark" aria-hidden="true">LH</span>
              <span className="platform-brand-label">{copy.workspaceLabel}</span>
            </Link>
            <nav className="platform-nav" aria-label={copy.navigationLabel}>
              <Link href={hrefFor("/admin")} aria-current={pathname === "/admin" ? "page" : undefined}>{copy.dashboard}</Link>
              <Link href={hrefFor("/admin/businesses")} aria-current={pathname.startsWith("/admin/businesses") ? "page" : undefined}>{copy.businesses}</Link>
              <Link href={hrefFor("/admin/projects")} aria-current={pathname.startsWith("/admin/projects") ? "page" : undefined}>{copy.projects}</Link>
              <Link href={hrefFor("/admin/administrators")} aria-current={pathname.startsWith("/admin/administrators") ? "page" : undefined}>{copy.administrators}</Link>
            </nav>
            <div className="platform-user">
              <LanguageSwitcher locale={activeLocale} labels={{ ariaLabel: copy.languageLabel, english: copy.localeEnglish, spanish: copy.localeSpanish }} compact />
              <span><strong>{identity.displayName}</strong>{identity.email}</span>
              <form action={signOutAction} onSubmit={async (event) => { event.preventDefault(); forgetTab(); try { await signOutFirebase(firebaseConfig); } finally { await signOutAction(); } }}>
                <Button type="submit" variant="secondary">{copy.signOut}</Button>
              </form>
            </div>
          </header>
          <main id="main" className="platform-main">{children}</main>
        </div>
      </ConfirmProvider>
    </ToastProvider>
  );
}
