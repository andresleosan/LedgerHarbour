import { messages, type SupportedLocale } from "@/i18n/config";
import type { ShellNavItem } from "@/modules/registry/shell-nav";

export type NavGroupId = "day" | "money" | "tax" | "books" | "business" | "other" | "account";

/** Where every known destination lives. A key that is not here goes to "other", so a new registration shows up without a shell change. */
export const NAV_GROUP_BY_KEY: Record<string, NavGroupId> = {
  home: "day", inbox: "day", upload: "day", calendar: "day", monthly: "day",
  invoices: "money", documents: "money", movements: "money", bank: "money", sales: "money", contacts: "money", payroll: "money",
  gst: "tax", year: "tax", "year-end": "tax", filings: "tax",
  reports: "books", ledger: "books", activity: "books",
  profile: "business", settings: "business", requests: "business", projects: "business",
  portfolio: "account", admin: "account",
};

export const NAV_GROUP_ORDER: readonly NavGroupId[] = ["day", "money", "tax", "books", "business", "other"];

const SHELL_ICONS = {
  home: "M3 11l9-8 9 8M5 10v10h14V10",
  requests: "M16 11a4 4 0 10-8 0M4 21c0-4 4-6 8-6M19 14v6M16 17h6",
  projects: "M3 7h7l2 2h9v11H3z",
} as const;

function labelOf(key: keyof typeof messages.en.ui.shell.nav): Record<SupportedLocale, string> {
  return { en: messages.en.ui.shell.nav[key], es: messages.es.ui.shell.nav[key] };
}

/** The destinations the shell owns, in the same shape as the registry's items so there is one code path. */
export const SHELL_NAV_ITEMS: readonly ShellNavItem[] = [
  { key: "home", href: "", label: labelOf("home"), icon: SHELL_ICONS.home, order: 0, mobile: false },
  { key: "upload", href: "/upload", label: labelOf("upload"), icon: "upload", order: 15, mobile: true },
  { key: "invoices", href: "/invoices", label: labelOf("invoices"), icon: "invoices", order: 32, mobile: false },
  { key: "documents", href: "/documents", label: labelOf("documents"), icon: "documents", order: 34, mobile: false },
  { key: "movements", href: "/movements", label: labelOf("movements"), icon: "movements", order: 36, mobile: false },
  { key: "year", href: "/year", label: labelOf("year"), icon: "year", order: 68, mobile: false },
  { key: "settings", href: "/settings/members", label: labelOf("settings"), icon: "settings", order: 95, mobile: false },
  { key: "requests", href: "/members", label: labelOf("requests"), icon: SHELL_ICONS.requests, order: 96, mobile: false },
  { key: "projects", href: "/projects", label: labelOf("projects"), icon: SHELL_ICONS.projects, order: 97, mobile: false },
];

/** Portfolio and Administration are not pages of a business: they sit in the Account group. */
export const ACCOUNT_NAV_ITEMS: readonly ShellNavItem[] = [
  { key: "portfolio", href: "/portfolio", label: labelOf("portfolio"), icon: "portfolio", order: 0, mobile: false },
  { key: "admin", href: "/admin", label: labelOf("admin"), icon: "admin", order: 1, mobile: false },
];

export interface NavModel {
  /** Home first, then at most three destinations flagged `mobile`, by order then key. */
  tabs: ShellNavItem[];
  /** Every destination in its group, groups in display order, empty groups left out. */
  groups: Array<{ id: NavGroupId; items: ShellNavItem[] }>;
  all: ShellNavItem[];
}

const byOrderThenKey = (left: ShellNavItem, right: ShellNavItem) => left.order - right.order || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0);

export function buildNavModel(shellItems: readonly ShellNavItem[], registryItems: readonly ShellNavItem[]): NavModel {
  const seen = new Set<string>();
  const all = [...shellItems, ...registryItems].filter((item) => !seen.has(item.key) && Boolean(seen.add(item.key))).sort(byOrderThenKey);
  const home = all.find((item) => item.key === "home");
  const candidates = all.filter((item) => item.mobile && item.key !== "home").slice(0, 3);
  const grouped = new Map<NavGroupId, ShellNavItem[]>();
  for (const item of all) {
    const known = NAV_GROUP_BY_KEY[item.key];
    const id: NavGroupId = known && known !== "account" ? known : "other";
    grouped.set(id, [...(grouped.get(id) ?? []), item]);
  }
  return {
    tabs: home ? [home, ...candidates] : candidates,
    groups: NAV_GROUP_ORDER.flatMap((id) => (grouped.has(id) ? [{ id, items: grouped.get(id) as ShellNavItem[] }] : [])),
    all,
  };
}

/**
 * Whether `item` is the page the user is on. `businessPath` is the path after /business/<id>, "" for the dashboard.
 * Home matches exactly; Settings matches every /settings/ page; any other item matches itself and its child pages.
 */
export function isCurrent(item: Pick<ShellNavItem, "key" | "href">, businessPath: string): boolean {
  if (item.key === "home") return businessPath === "";
  if (item.key === "settings") return businessPath.startsWith("/settings/");
  return businessPath === item.href || businessPath.startsWith(`${item.href}/`);
}

/** A navigation link carries the language and nothing else: filters such as tab, from and to must not follow the user to another page. */
export function navHref(path: string, locale: SupportedLocale): string {
  return `${path}?${new URLSearchParams({ locale }).toString()}`;
}
