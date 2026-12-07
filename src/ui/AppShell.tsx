"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import { resolveLocale } from "@/i18n/locale";
import type { AuthIdentity } from "@/modules/auth/auth-provider";
import type { FirebaseClientConfig } from "@/modules/auth/firebase-client";
import type { BusinessSummary } from "@/modules/tenancy/portfolio-service";
import type { ShellNavItem } from "@/modules/registry/shell-nav";
import { ConfirmProvider } from "@/ui/primitives/ConfirmDialog";
import { ToastProvider } from "@/ui/primitives/Toast";
import AccountMenu from "@/ui/shell/AccountMenu";
import MoreSheet from "@/ui/shell/MoreSheet";
import SettingsNav from "@/ui/shell/SettingsNav";
import Sidebar from "@/ui/shell/Sidebar";
import TabBar from "@/ui/shell/TabBar";
import { buildNavModel, SHELL_NAV_ITEMS } from "@/ui/shell/nav-model";
import type { ShellState } from "@/ui/shell/shell-context";

interface AppShellProps {
  children: ReactNode;
  identity: AuthIdentity;
  businesses: readonly BusinessSummary[];
  locale: "en" | "es";
  platformAdmin?: boolean;
  firebaseConfig?: FirebaseClientConfig;
  signOutAction: () => Promise<never>;
  /** Registered navigation per business, filtered by that business's profile on the server. */
  extraNav?: Record<string, readonly ShellNavItem[]>;
}

export default function AppShell({ children, identity, businesses, locale, platformAdmin = false, firebaseConfig, signOutAction, extraNav = {} }: AppShellProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [moreOpen, setMoreOpen] = useState(false);
  const activeLocale = searchParams?.get("locale") === "es" ? "es" : resolveLocale(locale);
  const copy = messages[activeLocale].ui.shell;
  const businessIdFromPath = pathname.match(/^\/business\/([^/]+)/)?.[1];
  // No fallback: the bar never points at a business the user did not choose.
  const activeBusiness = businesses.find((business) => business.isActive && business.id === businessIdFromPath);
  const hrefFor = (targetPath: string) => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.set("locale", activeLocale);
    return `${targetPath}?${params.toString()}`;
  };
  const model = activeBusiness ? buildNavModel(SHELL_NAV_ITEMS, extraNav[activeBusiness.id] ?? []) : { tabs: [], groups: [], all: [] };
  const state: ShellState = {
    locale: activeLocale,
    pathname,
    hrefFor,
    businesses,
    activeBusiness,
    businessPath: activeBusiness ? pathname.slice(`/business/${activeBusiness.id}`.length) : "",
    tabs: model.tabs,
    groups: model.groups,
    platformAdmin,
  };

  useEffect(() => { setMoreOpen(false); }, [pathname]);

  return (
    <ToastProvider>
      <ConfirmProvider>
        <div className="app-shell">
          <a className="lh-skip" href="#main">{copy.skipToContent}</a>
          <header className="shell-header">
            <a className="shell-brand" href={hrefFor("/portfolio")} aria-label="LedgerHarbour"><img className="shell-brand-logo" src="/brand/ledgerharbour-logo.png" alt="LedgerHarbour" width={142} height={95} /></a>
            <button type="button" className="shell-business-button" aria-haspopup="dialog" onClick={() => setMoreOpen(true)}>
              <span className="shell-business-name">{activeBusiness?.name ?? copy.chooseBusiness}</span>
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <div className="shell-header-account">
              <AccountMenu variant="header" identity={identity} locale={activeLocale} firebaseConfig={firebaseConfig} signOutAction={signOutAction} />
            </div>
          </header>
          <div className="shell-body">
            <aside className="shell-aside">
              <Sidebar state={state} />
            </aside>
            <div className="shell-content">
              <SettingsNav state={state} />
              <main id="main" className="shell-main">{children}</main>
            </div>
          </div>
          <TabBar state={state} moreOpen={moreOpen} onOpenMore={() => setMoreOpen(true)} />
          <MoreSheet state={state} open={moreOpen} onClose={() => setMoreOpen(false)} identity={identity} firebaseConfig={firebaseConfig} signOutAction={signOutAction} />
        </div>
      </ConfirmProvider>
    </ToastProvider>
  );
}
