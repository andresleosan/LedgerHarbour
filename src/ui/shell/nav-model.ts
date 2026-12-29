import { messages, type SupportedLocale } from "@/i18n/config";
import type { ShellNavItem } from "@/modules/registry/shell-nav";

type Label = Record<SupportedLocale, string>;
export type NavSectionId = keyof typeof messages.en.ui.shell.sections;

interface SectionDefinition { id: NavSectionId; pages: readonly string[]; icon?: string }

/** The menu: nine sections and the pages each one holds as tabs, in order. A page that is in none of them goes to "other". */
export const NAV_SECTIONS: readonly SectionDefinition[] = [
  { id: "home", pages: ["home"] },
  { id: "review", pages: ["inbox", "review-lines", "monthly"] },
  { id: "purchases", pages: ["invoices", "contacts", "documents"] },
  { id: "sales", pages: ["sales"], icon: "sales" },
  { id: "bank", pages: ["movements", "bank"], icon: "bank" },
  { id: "payroll", pages: ["payroll"] },
  { id: "tax", pages: ["calendar", "gst", "filings", "year-end"] },
  { id: "reports", pages: ["reports", "year", "ledger", "activity"] },
  { id: "settings", pages: ["profile", "accounts", "members", "categories", "reader", "advanced"], icon: "settings" },
];

/** Pages with no tab of their own: the tab they belong to stays marked. */
const PAGES_UNDER_TAB: Record<string, readonly string[]> = {
  movements: ["/movements/import"],
  members: ["/members"],
  advanced: ["/settings/workbook", "/settings/chart", "/settings/currencies", "/settings/danger-zone", "/projects"],
};

/** The settings as a list of rows: what Settings opens on the phone. */
export const SETTINGS_LIST = "/settings";

/** Pages that only mark their section in the menu, without its tabs. */
const PAGES_UNDER_SECTION: Record<string, readonly string[]> = {
  home: ["/setup"], reports: ["/explain"], calendar: ["/explain/gst", "/explain/yearend"], payroll: ["/explain/payroll"], profile: [SETTINGS_LIST],
};

function labelOf(key: keyof typeof messages.en.ui.shell.nav): Label {
  return { en: messages.en.ui.shell.nav[key], es: messages.es.ui.shell.nav[key] };
}

/** The destinations the shell owns, in the same shape as the registry's items so there is one code path. */
export const SHELL_NAV_ITEMS: readonly ShellNavItem[] = [
  { key: "home", href: "", label: labelOf("home"), icon: "home", order: 0 },
  { key: "review-lines", href: "/movements/review", label: labelOf("reviewLines"), icon: "movements", order: 12 },
  { key: "invoices", href: "/invoices", label: labelOf("invoices"), icon: "invoices", order: 32 },
  { key: "documents", href: "/documents", label: labelOf("documents"), icon: "documents", order: 34 },
  { key: "movements", href: "/movements", label: labelOf("movements"), icon: "movements", order: 36 },
  { key: "year", href: "/year", label: labelOf("year"), icon: "year", order: 68 },
  { key: "accounts", href: "/settings/accounts", label: labelOf("accounts"), icon: "settings", order: 91 },
  { key: "members", href: "/settings/members", label: labelOf("members"), icon: "settings", order: 92 },
  { key: "categories", href: "/settings/categories", label: labelOf("categories"), icon: "settings", order: 93 },
  { key: "reader", href: "/settings/reader", label: labelOf("reader"), icon: "settings", order: 94 },
  { key: "advanced", href: "/settings/advanced", label: labelOf("advanced"), icon: "settings", order: 95 },
];

/** The rows of the settings list, in the order of the tabs. */
export const SETTINGS_PAGES = [
  { key: "profile", href: "/profile" }, { key: "accounts", href: "/settings/accounts" }, { key: "members", href: "/settings/members" },
  { key: "categories", href: "/settings/categories" }, { key: "reader", href: "/settings/reader" }, { key: "advanced", href: "/settings/advanced" },
] as const;

/** The main action, not a page of the menu. */
export const UPLOAD_ITEM: ShellNavItem = { key: "upload", href: "/upload", label: labelOf("upload"), icon: "upload", order: 0 };

/** "My businesses" and Administration are not pages of a business: they sit with the account. */
export const ACCOUNT_NAV_ITEMS: readonly ShellNavItem[] = [
  { key: "portfolio", href: "/portfolio", label: labelOf("portfolio"), icon: "portfolio", order: 0 },
  { key: "admin", href: "/admin", label: labelOf("admin"), icon: "admin", order: 1 },
];

export interface NavSection {
  id: NavSectionId;
  label: Label;
  icon: string;
  /** The first page this business sees. */
  href: string;
  tabs: ShellNavItem[];
}

/** The sections with at least one visible page. `registryItems` comes already filtered by the business's profile. */
export function buildNavSections(shellItems: readonly ShellNavItem[], registryItems: readonly ShellNavItem[]): NavSection[] {
  const pages = new Map<string, ShellNavItem>();
  for (const item of [...shellItems, ...registryItems]) if (!pages.has(item.key)) pages.set(item.key, item);
  const known = new Set(NAV_SECTIONS.flatMap((section) => section.pages));
  const others = [...pages.values()].filter((item) => !known.has(item.key)).sort((left, right) => left.order - right.order || left.key.localeCompare(right.key));
  const names = { en: messages.en.ui.shell, es: messages.es.ui.shell };
  const tabLabel = (item: ShellNavItem): Label => {
    const key = item.key as keyof typeof names.en.tabs;
    return key in names.en.tabs ? { en: names.en.tabs[key], es: names.es.tabs[key] } : item.label;
  };
  return [...NAV_SECTIONS, { id: "other" as const, pages: others.map((item) => item.key) }].flatMap((section: SectionDefinition) => {
    const tabs = section.pages.flatMap((key) => pages.get(key) ?? []).map((item) => ({ ...item, label: tabLabel(item) }));
    if (tabs.length === 0) return [];
    return [{ id: section.id, label: { en: names.en.sections[section.id], es: names.es.sections[section.id] }, icon: section.icon ?? tabs[0].icon, href: tabs[0].href, tabs }];
  });
}

export interface NavPlace {
  section: NavSection;
  tab: ShellNavItem;
  /** Whether this page shows the section's tabs; a page about one thing (an invoice, a figure) does not. */
  showTabs: boolean;
}

/** Where `businessPath` (the path after /business/<id>, "" for Home) sits in the menu. The longest address that matches wins. */
export function placeOf(sections: readonly NavSection[], businessPath: string): NavPlace | null {
  let best: NavPlace | null = null;
  let length = -1;
  for (const section of sections) {
    for (const tab of section.tabs) {
      const pages = [tab.href, ...(PAGES_UNDER_TAB[tab.key] ?? [])];
      for (const href of [...pages, ...(PAGES_UNDER_SECTION[tab.key] ?? [])]) {
        const matches = businessPath === href || (href !== "" && (businessPath.startsWith(`${href}/`) || businessPath.startsWith(`${href}.`)));
        if (!matches || href.length <= length) continue;
        length = href.length;
        best = { section, tab, showTabs: section.tabs.length > 1 && pages.includes(businessPath) };
      }
    }
  }
  return best;
}

/** A navigation link carries the language and nothing else: filters such as tab, from and to must not follow the user to another page. */
export function navHref(path: string, locale: SupportedLocale): string {
  return `${path}?${new URLSearchParams({ locale }).toString()}`;
}
