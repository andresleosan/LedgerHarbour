/**
 * The menu the seeded profile (GST registered, employer) shows, as plain data. The e2e loader cannot import the app's
 * JSON messages, so the list is written out; tests/unit/ui/nav-model.test.ts checks it against buildNavSections.
 */
export interface ExpectedPage { key: string; href: string }
export interface ExpectedSection { key: string; tabs: ExpectedPage[] }

/** On the phone bar, with Upload and More. */
export const EXPECTED_TAB_KEYS = ["home", "review", "upload", "purchases"] as const;

export const EXPECTED_SECTIONS: ExpectedSection[] = [
  { key: "home", tabs: [{ key: "home", href: "" }] },
  { key: "review", tabs: [{ key: "inbox", href: "/inbox" }, { key: "review-lines", href: "/movements/review" }, { key: "monthly", href: "/monthly" }] },
  { key: "purchases", tabs: [{ key: "invoices", href: "/invoices" }, { key: "contacts", href: "/contacts" }, { key: "documents", href: "/documents" }] },
  { key: "sales", tabs: [{ key: "sales", href: "/sales" }] },
  { key: "bank", tabs: [{ key: "movements", href: "/movements" }, { key: "bank", href: "/bank" }] },
  { key: "payroll", tabs: [{ key: "payroll", href: "/payroll" }] },
  { key: "tax", tabs: [{ key: "calendar", href: "/calendar" }, { key: "gst", href: "/gst" }, { key: "filings", href: "/filings" }, { key: "year-end", href: "/year-end" }] },
  { key: "reports", tabs: [{ key: "reports", href: "/reports" }, { key: "year", href: "/year" }, { key: "ledger", href: "/ledger" }, { key: "activity", href: "/activity" }] },
  { key: "settings", tabs: [
    { key: "profile", href: "/profile" }, { key: "accounts", href: "/settings/accounts" }, { key: "members", href: "/settings/members" },
    { key: "categories", href: "/settings/categories" }, { key: "reader", href: "/settings/reader" }, { key: "advanced", href: "/settings/advanced" },
  ] },
];
