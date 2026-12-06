"use client";

import type { ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import type { AuthIdentity } from "@/modules/auth/auth-provider";
import { signOutFirebaseUser, type FirebaseClientConfig } from "@/modules/auth/firebase-client";
import type { BusinessSummary } from "@/modules/tenancy/portfolio-service";
import BusinessSwitcher from "@/ui/BusinessSwitcher";
import LanguageSwitcher from "@/ui/LanguageSwitcher";
import type { ShellNavItem } from "@/modules/registry/shell-nav";

const businessLinks = [
  { key: "upload", path: "/upload" },
  { key: "invoices", path: "/invoices" },
  { key: "documents", path: "/documents" },
  { key: "movements", path: "/movements" },
  { key: "year", path: "/year" },
  { key: "settings", path: "/settings/members" },
] as const;

const settingsLinks = [
  { path: "members", en: "Members", es: "Miembros" },
  { path: "accounts", en: "Accounts and year", es: "Cuentas y ejercicio" },
  { path: "workbook", en: "Workbook", es: "Libro" },
  { path: "categories", en: "Categories", es: "Categorías" },
  { path: "currencies", en: "Currencies", es: "Monedas" },
  { path: "danger-zone", en: "Danger zone", es: "Zona de peligro" },
] as const;

const icons = {
  portfolio: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  admin: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  invoices: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  documents: "M7 3h7l5 5v13H7zM14 3v5h5",
  movements: "M7 7h13M16 3l4 4-4 4M17 17H4M8 13l-4 4 4 4",
  year: "M4 6h16v15H4zM4 10h16M8 3v6M16 3v6",
  settings: "M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4",
} as const;

function NavIcon({ name }: { name: string }) {
  const path = name in icons ? icons[name as keyof typeof icons] : name;
  return <svg className="shell-nav-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d={path} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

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
  const activeLocale = searchParams.get("locale") === "es" ? "es" : locale;
  const businessIdFromPath = pathname.match(/^\/business\/([^/]+)/)?.[1];
  const activeBusiness = businesses.find((business) => business.isActive && business.id === businessIdFromPath)
    ?? (pathname === "/portfolio" ? businesses.find((business) => business.isActive) : undefined);
  const hrefFor = (targetPath: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("locale", activeLocale);
    return `${targetPath}?${params.toString()}`;
  };
  const copy = activeLocale === "es"
    ? {
        portfolio: "Portfolio",
        upload: "Cargar",
        invoices: "Facturas / revisión",
        documents: "Documentos",
        movements: "Movimientos",
        year: "Ejercicio",
        settings: "Configuración",
        signOut: "Cerrar sesión",
         workspace: "Espacio de trabajo",
         platform: "Administración",
      }
    : {
        portfolio: "Portfolio",
        upload: "Upload",
        invoices: "Invoices / review",
        documents: "Documents",
        movements: "Movements",
        year: "Year",
        settings: "Settings",
        signOut: "Sign out",
         workspace: "Workspace",
         platform: "Administration",
      };

  const businessPath = activeBusiness ? pathname.slice(`/business/${activeBusiness.id}`.length) : "";
  const isCurrent = (path: string) => path === "/settings/members" ? businessPath.startsWith("/settings/") : businessPath === path || businessPath.startsWith(`${path}/`);

  return (
    <div className="app-shell">
      <style>{`
        :root { color-scheme: light; }
        * { box-sizing: border-box; }
         body { margin: 0; background: #f7f8f5; color: #17313b; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
        a { color: inherit; }
        .app-shell { --lh-navy: #17313b; --lh-teal: #0b7772; --lh-teal-dark: #075b57; --lh-off-white: #f7f8f5; --lh-surface: #fff; --lh-border: #cbd9d5; --lh-muted: #49636b; --lh-coral: #d46d42; --lh-coral-focus: #8b452f; --lh-danger: #913f35; min-height: 100vh; background: radial-gradient(circle at 90% 0%, #e0f0e9 0, transparent 28%), var(--lh-off-white); }
        .shell-header { display: grid; grid-template-columns: 1fr auto; gap: 24px; align-items: center; width: min(100% - 40px, 1240px); margin: 0 auto; padding: 14px 0; border-bottom: 1px solid #d6e1dc; }
         .shell-brand { display: inline-flex; align-items: center; width: fit-content; color: #17313b; font-weight: 850; letter-spacing: .02em; text-decoration: none; }
         .shell-brand-logo { display: block; width: 142px; height: 95px; object-fit: contain; }
        .shell-nav { display: grid; gap: 2px; padding: 8px; border: 1px solid #d2e0da; border-radius: 16px; background: #fff; }
        .shell-nav a, .shell-nav-disabled { min-height: 44px; display: flex; align-items: center; gap: 10px; border-radius: 10px; padding: 0 10px; color: #49636b; font-size: .88rem; font-weight: 750; text-decoration: none; }
        .shell-nav a:hover { background: #edf7f3; color: #075b57; } .shell-nav a[aria-current="page"] { background: #d9eeea; color: #075b57; box-shadow: inset 3px 0 0 var(--lh-teal); } .shell-nav-icon { flex: none; } .shell-nav-short { display: none; }
        .shell-nav-disabled { cursor: not-allowed; opacity: .6; } .settings-nav { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 18px; padding: 4px; border: 1px solid #d2e0da; border-radius: 12px; background: #fff; } .settings-nav a { min-height: 40px; display: inline-flex; align-items: center; border-radius: 9px; padding: 0 12px; color: #49636b; font-size: .84rem; font-weight: 750; text-decoration: none; white-space: nowrap; } .settings-nav a:hover { background: #edf7f3; } .settings-nav a[aria-current="page"] { background: var(--lh-navy); color: #fff; } .settings-nav a:focus-visible { outline: 3px solid var(--lh-coral-focus); outline-offset: 2px; }
         .shell-user { display: flex; align-items: center; justify-content: flex-end; gap: 14px; color: #49636b; font-size: .78rem; }
        .shell-user strong { display: block; color: #17313b; font-size: .84rem; }
        .sign-out { border: 1px solid #9bb7b0; border-radius: 8px; padding: 8px 10px; background: #fff; color: #315b60; cursor: pointer; font: inherit; font-size: .78rem; font-weight: 800; }
        .shell-body { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 28px; align-items: start; width: min(100% - 40px, 1240px); margin: 0 auto; padding: 26px 0 60px; } .shell-content, .shell-main { min-width: 0; }
        .shell-aside { position: sticky; top: 18px; display: grid; gap: 14px; max-height: calc(100vh - 36px); overflow-y: auto; }
        .business-switcher { padding: 16px; border: 1px solid #d2e0da; border-radius: 16px; background: #fff; box-shadow: 0 12px 30px rgba(23,49,59,.06); } .business-option a[aria-current="page"] { background: #edf7f3; box-shadow: inset 3px 0 0 var(--lh-teal); }
        .shell-label { margin: 0 0 10px; color: #55716f; font-size: .72rem; font-weight: 850; letter-spacing: .1em; text-transform: uppercase; }
        .business-list { display: grid; gap: 7px; }
        .business-option a, .business-option-disabled { display: block; padding: 10px; border-radius: 10px; text-decoration: none; }
        .business-option a:hover { background: #edf7f3; }
        .business-option-disabled { background: #f4f6f4; cursor: not-allowed; }
         .business-option-name { display: block; min-width: 0; overflow-wrap: anywhere; font-size: .85rem; font-weight: 800; }
         .business-option-meta { display: flex; align-items: center; justify-content: space-between; gap: 5px; margin-top: 6px; color: #536b69; font-size: .7rem; text-transform: capitalize; }
        .status-badge { display: inline-flex; align-items: center; border-radius: 999px; padding: 3px 7px; font-size: .66rem; font-weight: 850; text-transform: none; }
        .status-badge-active { background: #d9eeea; color: #075b57; }
        .status-badge-inactive { background: #f4dbd2; color: #793e35; }
        .status-badge-neutral { background: #e8efed; color: #49636b; }
         .language-switcher { display: inline-flex; align-items: center; gap: 2px; padding: 3px; border: 1px solid #9bb7b0; border-radius: 999px; background: #fff; transition: background-color .18s ease, border-color .18s ease; }
         .language-switcher a { border-radius: 999px; padding: 6px 8px; color: #315b60; font-size: .76rem; font-weight: 800; text-decoration: none; }
         .language-switcher a:hover, .language-switcher a[aria-current="page"] { background: #d9eeea; color: #075b57; }
          .language-switcher a:focus-visible, .app-shell button:focus-visible, .app-shell a:focus-visible, .app-shell input:focus-visible, .app-shell textarea:focus-visible, .app-shell summary:focus-visible { outline: 3px solid var(--lh-coral-focus); outline-offset: 3px; }
          .app-shell .invoice-hero a:focus-visible, .app-shell .review-preview a:focus-visible { outline-color: #fff; }
         .operational-page { min-width: 0; }
         .page-shell { width: min(100%, 980px); margin: 0 auto; }
         .page-back { display: inline-flex; margin-bottom: 20px; color: var(--lh-teal); font-weight: 800; text-decoration: none; }
         .page-card { padding: clamp(22px, 4vw, 34px); border: 1px solid var(--lh-border); border-radius: 16px; background: var(--lh-surface); box-shadow: 0 14px 34px rgba(23, 49, 59, .07); }
         .page-eyebrow { margin: 0 0 10px; color: var(--lh-teal); font-size: .74rem; font-weight: 850; letter-spacing: .14em; text-transform: uppercase; }
         .page-title { margin: 0; color: var(--lh-navy); font-size: clamp(1.85rem, 4vw, 3.1rem); line-height: 1.05; letter-spacing: -.045em; overflow-wrap: anywhere; }
         .page-description { color: var(--lh-muted); line-height: 1.6; }
         .page-input, .page-textarea { width: 100%; min-height: 44px; border: 1px solid #9fbab1; border-radius: 9px; padding: 10px 12px; color: var(--lh-navy); background: #fff; font: inherit; }
         .page-textarea { min-height: 82px; resize: vertical; }
         .primary-button, .secondary-button, .tertiary-button { min-height: 44px; border: 1px solid var(--lh-teal); border-radius: 9px; padding: 0 14px; cursor: pointer; font: inherit; font-weight: 800; transition: transform .18s ease, background-color .18s ease, border-color .18s ease; }
         .primary-button { background: var(--lh-teal); color: #fff; }
         .primary-button:hover { background: var(--lh-teal-dark); transform: translateY(-1px); }
         .secondary-button { border-color: #c48670; background: #fff7f2; color: #793e35; }
         .secondary-button:hover { background: #f4dbd2; }
         .tertiary-button { border-color: #8ba6a0; background: #fff; color: #315b60; }
         .tertiary-button:hover { background: #edf7f3; }
         .primary-button:disabled, .secondary-button:disabled, .tertiary-button:disabled, .sign-out:disabled { cursor: wait; opacity: .58; }
         .page-error { color: var(--lh-danger); font-weight: 750; }
         .page-feedback { color: var(--lh-teal-dark); font-weight: 750; }
         .page-empty { color: var(--lh-muted); }
         .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
         .upload-shell { max-width: 760px; }
         .upload-card { margin-top: 6px; }
         .upload-drop { display: grid; gap: 12px; margin-top: 24px; padding: 22px; border: 2px dashed #8db6b0; border-radius: 14px; background: #f5fbf8; }
         .upload-hint { margin: 0; font-size: .88rem; }
         .upload-drop button { justify-self: start; }
         .upload-actions { display: flex; flex-wrap: wrap; gap: 10px; }
         .upload-actions button { flex: 1 1 160px; }
         .upload-queue { display: grid; gap: 10px; margin: 18px 0 0; padding: 0; list-style: none; }
         .upload-item { display: grid; grid-template-columns: 56px minmax(0, 1fr); gap: 12px; align-items: start; padding: 12px; border: 1px solid var(--lh-border); border-radius: 12px; background: var(--lh-surface); }
         .upload-thumb { display: grid; place-items: center; width: 56px; height: 56px; border: 1px solid var(--lh-border); border-radius: 8px; object-fit: cover; background: #edf7f3; color: var(--lh-muted); font-size: .78rem; font-weight: 800; }
         .upload-item-body { display: grid; gap: 6px; min-width: 0; }
         .upload-item-body p { margin: 0; }
         .upload-name { color: var(--lh-navy); font-weight: 800; overflow-wrap: anywhere; }
         .upload-item progress { width: 100%; height: 8px; accent-color: var(--lh-teal); }
         .upload-links { display: flex; flex-wrap: wrap; gap: 0 16px; }
         .upload-links a { display: inline-flex; align-items: center; min-height: 44px; overflow-wrap: anywhere; }
         .invoice-shell { max-width: 1040px; }
         .invoice-hero { display: flex; justify-content: space-between; gap: 24px; align-items: flex-end; margin-bottom: 22px; padding: 28px; border-radius: 16px; background: var(--lh-navy); color: #fff; }
         .invoice-hero .page-eyebrow { color: #a8d5c9; }
         .invoice-hero .page-title { color: #fff; }
         .invoice-hero .page-description { color: #d9e8e2; max-width: 620px; }
         .invoice-settings { display: flex; flex-wrap: wrap; gap: 8px; }
         .invoice-settings a { border: 1px solid #9acabd; border-radius: 9px; padding: 10px 12px; color: #fff; font-weight: 750; text-decoration: none; }
         .invoice-settings a:hover { background: #315b60; }
         .invoice-filters { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 18px; }
         .filter-button { min-height: 42px; border: 1px solid #a9c4bc; border-radius: 9px; padding: 0 13px; background: #fff; color: #315b60; cursor: pointer; font: inherit; font-weight: 750; }
         .filter-button[aria-pressed="true"] { border-color: var(--lh-teal); background: #d7eee8; color: var(--lh-teal-dark); }
         .invoice-list { display: grid; gap: 10px; }
         .invoice-row { display: flex; justify-content: space-between; align-items: center; gap: 14px; padding: 16px; border: 1px solid var(--lh-border); border-radius: 12px; background: #fff; }
          .invoice-row > div:first-child, .settings-item > div:first-child { min-width: 0; overflow-wrap: anywhere; }
          .invoice-row strong, .settings-item strong, .settings-item small { overflow-wrap: anywhere; }
         .invoice-row p { margin: 5px 0 0; color: var(--lh-muted); font-size: .86rem; }
         .invoice-row a { display: inline-flex; align-items: center; color: #315b60; text-decoration: none; white-space: nowrap; }
         .review-shell { max-width: 1120px; }
         .review-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; }
         .review-preview { min-height: 500px; background: var(--lh-navy); color: #fff; }
         .review-preview .page-title { color: #fff; }
         .review-preview p { color: #d6e8e0; line-height: 1.6; }
         .review-preview a { display: inline-flex; align-items: center; color: #315b60; text-decoration: none; }
         .review-fields { display: grid; gap: 12px; margin-top: 20px; }
         .review-field { display: grid; gap: 6px; }
         .review-field label { font-weight: 750; }
         .review-coding { display: grid; gap: 12px; padding-top: 14px; border-top: 1px solid var(--lh-border); }
         .review-coding .tertiary-button { justify-self: start; }
         .coding-line { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 9rem) auto; gap: 8px; align-items: end; }
         .coding-hint { margin: 0; color: var(--lh-muted); font-size: .88rem; }
         .review-choice { display: grid; gap: 8px; min-width: 0; margin: 0; padding: 0; border: 0; }
         .review-choice legend { padding: 0; font-weight: 750; }
         .review-choice > label { display: flex; align-items: center; gap: 10px; min-height: 44px; overflow-wrap: anywhere; }
         .review-choice input[type="radio"] { flex: none; width: 20px; height: 20px; margin: 0; }
         .review-banner { margin: 0 0 14px; padding: 12px 14px; border: 1px solid #e3b7a8; border-radius: 10px; background: #f4dbd2; color: #793e35; font-weight: 750; }
         @media (max-width: 650px) { .coding-line { grid-template-columns: minmax(0, 1fr); } }
         .low-confidence { border-color: #c77c52; background: #fff7ed; }
         .confidence { color: #8d4d2d; font-size: .78rem; }
         .review-actions, .page-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px; }
         .review-actions button, .page-actions button { flex: 0 1 auto; }
         .members-shell { max-width: 820px; }
         .request-list, .settings-items, .settings-members-list { display: grid; gap: 10px; margin-top: 22px; }
         .request-row, .settings-item { display: flex; justify-content: space-between; align-items: center; gap: 14px; padding: 15px; border: 1px solid #d0ded8; border-radius: 12px; background: #fff; }
         .request-id, .request-role, .member-id, .member-role { margin: 0; }
         .request-id, .member-id { font-weight: 750; overflow-wrap: anywhere; }
         .request-role, .member-role { margin-top: 5px; color: var(--lh-muted); font-size: .86rem; }
         .settings-shell, .currency-shell, .settings-members-shell { max-width: 900px; }
         .settings-create, .currency-create { display: grid; gap: 9px; margin: 22px 0; }
         .settings-create { grid-template-columns: minmax(0, 1fr) auto; }
         .currency-create { grid-template-columns: 2fr 1fr 1fr 1fr auto; }
         .settings-item small { display: block; margin-top: 4px; color: var(--lh-muted); }
         .workbook-shell .page-card + .page-card { margin-top: 18px; }
         .workbook-shell h2 { margin: 0 0 10px; color: var(--lh-navy); font-size: 1.15rem; }
         .workbook-list { display: grid; gap: 6px; margin: 0; padding-left: 20px; overflow-wrap: anywhere; }
         .workbook-group { margin-top: 14px; border-top: 1px solid var(--lh-border); }
         .workbook-group summary { min-height: 44px; padding: 10px 0; color: var(--lh-navy); font-weight: 800; cursor: pointer; }
         .workbook-group .settings-items { margin-top: 8px; }
         .workbook-group .settings-item > div:first-child { flex: 1 1 auto; }
         .workbook-rename { display: grid; gap: 9px; margin-top: 10px; }
         .workbook-rename .page-actions { margin-top: 0; }
         .money-shell .page-card + .page-card { margin-top: 18px; }
         .money-shell h2, .money-shell h3 { margin: 0 0 10px; color: var(--lh-navy); font-size: 1.15rem; }
         .money-shell h3 { margin-top: 22px; font-size: 1rem; }
         .money-shell .settings-item > div:first-child { flex: 1 1 auto; }
         .money-form { display: grid; gap: 12px; margin-top: 12px; }
         .money-form .page-actions { margin-top: 0; }
         .money-add { padding-top: 6px; border-top: 1px solid var(--lh-border); }
         .money-dates { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: 12px; }
         .money-field, .money-kind { display: grid; gap: 6px; min-width: 0; margin: 0; padding: 0; border: 0; }
         .money-field > label, .money-kind legend { padding: 0; font-weight: 750; }
         .money-kind > div { display: flex; flex-wrap: wrap; gap: 0 18px; }
         .money-kind label { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; cursor: pointer; }
         .money-kind input { width: 20px; height: 20px; margin: 0; accent-color: var(--lh-teal); }
         .money-hint { margin: 0; color: var(--lh-muted); font-size: .88rem; line-height: 1.5; }
         .money-shell .page-card > .money-hint { margin: 12px 0; }
         .money-link { display: inline-flex; align-items: center; min-height: 44px; color: var(--lh-teal); font-weight: 800; }
         .movement-kinds > div { display: grid; gap: 8px; }
         .movement-kinds label { min-height: 52px; padding: 10px 14px; border: 1px solid var(--lh-border); border-radius: 12px; background: #fff; }
         .movement-kinds label:has(input:checked) { border-color: var(--lh-teal); background: #edf7f3; }
         .movement-balances { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: 12px; }
         .movement-balance { min-width: 0; padding: 15px; border: 1px solid #d0ded8; border-radius: 12px; }
         .money-shell .movement-balance h3 { margin: 0 0 8px; overflow-wrap: anywhere; }
         .movement-balance dl { display: grid; gap: 6px; margin: 0; }
         .movement-balance dl > div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 12px; }
         .movement-balance dt { color: var(--lh-muted); }
         .movement-balance dd, .movement-amount { margin: 0; color: var(--lh-navy); font-weight: 850; font-variant-numeric: tabular-nums; white-space: nowrap; }
         .movement-filter { max-width: 22rem; }
         .movement-side { display: grid; justify-items: end; gap: 8px; }
         .movement-side .page-actions { margin-top: 0; }
         .movement-origin { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #edf7f3; color: #315b60; font-size: .78rem; font-weight: 800; }
         @media (max-width: 650px) { .movement-side { justify-items: stretch; } }
         .app-shell select:focus-visible { outline: 3px solid var(--lh-coral-focus); outline-offset: 3px; }
         .member-info { min-width: 0; }
         .transfer-panel { margin-top: 22px; padding: 18px; border: 1px solid #e1b9a8; border-radius: 12px; background: #fff6ef; }
         .transfer-panel h2 { margin: 0; font-size: 1.15rem; }
         .transfer-panel p { color: var(--lh-muted); line-height: 1.5; }
         .transfer-panel label, .danger-label { display: block; font-weight: 750; }
         .transfer-panel .page-input, .danger-label .page-input { margin-top: 7px; }
         .danger-shell { max-width: 720px; }
         .danger-card { border-color: #e1b9a8; }
         .danger-eyebrow { color: var(--lh-danger); }
         .danger-warning { padding: 15px; border-left: 4px solid #bb584b; background: #fff1eb; color: #6e382f; line-height: 1.55; }
         .danger-action { border-color: #bb584b; }
         @media (max-width: 900px) { .shell-body { grid-template-columns: 200px minmax(0, 1fr); gap: 18px; } }
         @media (max-width: 900px) { .currency-create { grid-template-columns: 1fr 1fr; } .currency-create input:first-of-type { grid-column: span 2; } }
          @media (max-width: 650px) { .shell-header, .shell-body { width: min(100% - 28px, 1240px); } .shell-header { gap: 12px; } .shell-brand-logo { width: 116px; height: 77px; } .shell-user span { display: none; } .shell-body { display: flex; flex-direction: column; align-items: stretch; gap: 18px; padding-bottom: calc(96px + env(safe-area-inset-bottom)); } .shell-aside { display: contents; max-height: none; } .business-switcher { order: 2; } .shell-content { order: 1; width: 100%; } .shell-nav { position: fixed; z-index: 20; left: 0; right: 0; bottom: 0; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 0; padding: 6px 4px calc(6px + env(safe-area-inset-bottom)); border: 0; border-top: 1px solid #d2e0da; border-radius: 0; box-shadow: 0 -8px 24px rgba(23,49,59,.08); } .shell-nav a { flex-direction: column; justify-content: center; gap: 3px; min-height: 54px; padding: 4px 2px; font-size: .6rem; letter-spacing: -.02em; line-height: 1.15; text-align: center; overflow-wrap: anywhere; } .shell-nav .shell-nav-long { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; } .shell-nav .shell-nav-short { display: inline; } .shell-nav a[aria-current="page"] { box-shadow: inset 0 3px 0 var(--lh-teal); } .shell-nav-disabled, .shell-nav:has(a[href*="/business/"]) .shell-nav-portfolio, .shell-nav .shell-nav-desktop-only { display: none; } .settings-nav a { min-height: 36px; padding: 0 10px; } .page-shell { width: 100%; } .invoice-hero { display: block; } .invoice-settings { margin-top: 18px; } .review-grid { grid-template-columns: 1fr; } .review-preview { min-height: auto; } .request-row, .settings-item { align-items: stretch; flex-direction: column; } .page-actions { width: 100%; } .page-actions button { flex: 1 1 100%; } .settings-create, .currency-create { grid-template-columns: 1fr; } .currency-create input:first-of-type { grid-column: auto; } .upload-drop { padding: 18px; } }
         .year-actions a { display: inline-flex; align-items: center; justify-content: center; text-align: center; text-decoration: none; }
         .year-sheets { margin-top: 14px; }
         .year-counts { margin-top: 14px; }
         .movement-balance .year-subtotal { padding-top: 6px; border-top: 1px solid var(--lh-border); }
         .year-subtotal dt { color: var(--lh-navy); font-weight: 800; }
         .year-refresh { align-items: center; justify-content: space-between; }
         .year-refresh p { margin: 0; }
         @media (max-width: 650px) { .year-actions a { flex: 1 1 100%; } }
        @media (prefers-reduced-motion: reduce) { *, *::before, *::after { scroll-behavior: auto !important; transition-duration: .01ms !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important; } }
      `}</style>
      <header className="shell-header">
          <a className="shell-brand" href={hrefFor("/portfolio")} aria-label="LedgerHarbour"><img className="shell-brand-logo" src="/brand/ledgerharbour-logo.png" alt="LedgerHarbour" width={142} height={95} /></a>
          <div className="shell-user"><LanguageSwitcher locale={activeLocale} /><span><strong>{identity.displayName}</strong>{identity.email}</span><form action={signOutAction} onSubmit={async (event) => { event.preventDefault(); try { await signOutFirebaseUser(firebaseConfig); } finally { await signOutAction(); } }}><button className="sign-out" type="submit">{copy.signOut}</button></form></div>
       </header>
       <div className="shell-body">
         <aside className="shell-aside">
           <BusinessSwitcher businesses={businesses} locale={activeLocale} activeBusinessId={businessIdFromPath} />
           <nav className="shell-nav" aria-label={copy.workspace}>
             <a className="shell-nav-portfolio" href={hrefFor("/portfolio")} aria-current={pathname === "/portfolio" ? "page" : undefined}><NavIcon name="portfolio" />{copy.portfolio}</a>
             {platformAdmin && <a href={hrefFor("/admin")} aria-current={pathname.startsWith("/admin") ? "page" : undefined}><NavIcon name="admin" /><span className="shell-nav-long">{copy.platform}</span><span className="shell-nav-short" aria-hidden="true">Admin</span></a>}
             {businessLinks.map(({ key, path }) => activeBusiness
               ? <a key={key} href={hrefFor(`/business/${activeBusiness.id}${path}`)} aria-current={isCurrent(path) ? "page" : undefined}><NavIcon name={key} />{copy[key]}</a>
               : <span key={key} className="shell-nav-disabled"><NavIcon name={key} />{copy[key]}</span>)}
             {activeBusiness && (extraNav[activeBusiness.id] ?? []).map((item) => (
               <a key={item.key} className={item.mobile ? undefined : "shell-nav-desktop-only"} href={hrefFor(`/business/${activeBusiness.id}${item.href}`)} aria-current={isCurrent(item.href) ? "page" : undefined}><NavIcon name={item.icon} />{item.label[activeLocale]}</a>
             ))}
           </nav>
         </aside>
         <div className="shell-content">
           {activeBusiness && pathname.includes("/settings/") && (
             <nav className="settings-nav" aria-label={copy.settings}>
               {settingsLinks.map(({ path, en, es }) => <a key={path} href={hrefFor(`/business/${activeBusiness.id}/settings/${path}`)} aria-current={pathname.endsWith(`/settings/${path}`) ? "page" : undefined}>{activeLocale === "es" ? es : en}</a>)}
             </nav>
           )}
           <main className="shell-main">{children}</main>
         </div>
       </div>
    </div>
  );
}
