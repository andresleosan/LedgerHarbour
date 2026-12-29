"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import { resolveLocale } from "@/i18n/locale";
import { can } from "@/modules/permissions/authorize";
import type { AuthIdentity } from "@/modules/auth/auth-provider";
import type { FirebaseClientConfig } from "@/modules/auth/firebase-config";
import type { BusinessSummary } from "@/modules/tenancy/portfolio-service";
import type { ShellNavItem } from "@/modules/registry/shell-nav";
import { ConfirmProvider } from "@/ui/primitives/ConfirmDialog";
import { ToastProvider } from "@/ui/primitives/Toast";
import AccountMenu from "@/ui/shell/AccountMenu";
import BusinessSheet from "@/ui/shell/BusinessSheet";
import MoreSheet from "@/ui/shell/MoreSheet";
import SectionNav from "@/ui/shell/SectionNav";
import ShellMenu from "@/ui/shell/ShellMenu";
import Sidebar from "@/ui/shell/Sidebar";
import TabBar from "@/ui/shell/TabBar";
import { claimTab } from "@/ui/shell/tab-memory";
import { buildNavSections, navHref, placeOf, SHELL_NAV_ITEMS } from "@/ui/shell/nav-model";
import { usePendingCount } from "@/ui/shell/pending-count";
import type { ShellState } from "@/ui/shell/shell-context";
import { ViewerProvider } from "@/ui/shell/viewer-context";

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
  const [sheet, setSheet] = useState<"more" | "business" | null>(null);
  // While the shell is drawn, before the forms inside it look for what was being typed.
  useState(() => claimTab(identity.providerUserId));
  const activeLocale = searchParams?.get("locale") === "es" ? "es" : resolveLocale(locale);
  const copy = messages[activeLocale].ui.shell;
  const businessIdFromPath = pathname.match(/^\/business\/([^/]+)/)?.[1];
  // No fallback: the bar never points at a business the user did not choose.
  const activeBusiness = businesses.find((business) => business.isActive && business.id === businessIdFromPath);
  const hrefFor = (targetPath: string) => navHref(targetPath, activeLocale);
  const sections = activeBusiness ? buildNavSections(SHELL_NAV_ITEMS, extraNav[activeBusiness.id] ?? []) : [];
  const businessPath = activeBusiness ? pathname.slice(`/business/${activeBusiness.id}`.length) : "";
  const pending = usePendingCount(activeBusiness?.id, pathname);
  /** No business is open: only the logo, the account and the page. */
  const bare = !activeBusiness;
  const canEdit = activeBusiness ? can(activeBusiness.role, "edit_finance") : true;
  const state: ShellState = {
    locale: activeLocale,
    pathname,
    hrefFor,
    businesses,
    activeBusiness,
    businessPath,
    sections,
    place: placeOf(sections, businessPath),
    pending,
    canEdit,
    platformAdmin,
  };

  useEffect(() => { setSheet(null); }, [pathname]);

  return (
    <ToastProvider>
      <ConfirmProvider>
        <div className="app-shell" data-bare={bare ? "" : undefined}>
          <a className="lh-skip" href="#main">{copy.skipToContent}</a>
          <header className="shell-header">
            <a className="shell-brand" href={hrefFor(activeBusiness ? `/business/${activeBusiness.id}` : "/portfolio")} aria-label="LedgerHarbour"><span className="shell-brand-shield"><img src="/brand/ledgerharbour-logo-360.png" alt="LedgerHarbour" width={90} height={60} /></span><span className="shell-brand-name" aria-hidden="true">LedgerHarbour</span></a>
            {/* A name that opens something only when there is something to choose. */}
            {!activeBusiness ? null : businesses.length > 1 ? (
              <button type="button" className="shell-business-button" aria-haspopup="dialog" onClick={() => setSheet("business")}>
                <span className="shell-business-name">{activeBusiness.name}<span className="sr-only">: {copy.switchBusiness}</span></span>
                <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
            ) : <p className="shell-business-name shell-business-only">{activeBusiness.name}</p>}
            <div className="shell-header-account">
              <ShellMenu className="shell-account-menu" summary={<><span className="sr-only">{copy.account}: </span><span className="shell-switch-name">{identity.displayName || identity.email}</span></>}>
                <AccountMenu state={state} identity={identity} firebaseConfig={firebaseConfig} signOutAction={signOutAction} />
              </ShellMenu>
            </div>
          </header>
          <div className="shell-body">
            {activeBusiness ? <aside className="shell-aside"><Sidebar state={state} activeBusiness={activeBusiness} /></aside> : null}
            <div className="shell-content">
              <SectionNav state={state} />
              <main id="main" className="shell-main"><ViewerProvider value={canEdit}>{children}</ViewerProvider></main>
            </div>
          </div>
          {activeBusiness ? (
            <>
              <TabBar state={state} activeBusiness={activeBusiness} moreOpen={sheet === "more"} onOpenMore={() => setSheet("more")} />
              <MoreSheet state={state} open={sheet === "more"} onClose={() => setSheet(null)} identity={identity} firebaseConfig={firebaseConfig} signOutAction={signOutAction} />
              <BusinessSheet state={state} open={sheet === "business"} onClose={() => setSheet(null)} />
            </>
          ) : null}
        </div>
      </ConfirmProvider>
    </ToastProvider>
  );
}
