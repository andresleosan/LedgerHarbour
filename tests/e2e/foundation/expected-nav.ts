/**
 * The destinations the seeded profile (GST registered, employer) shows, as plain data. The e2e loader cannot import
 * the app's JSON messages, so the list is written out; tests/unit/ui/nav-model.test.ts checks it against buildNavModel.
 */
export interface ExpectedNavItem { key: string; href: string }

export const EXPECTED_TAB_KEYS = ["home", "inbox", "upload", "calendar"] as const;

export const EXPECTED_NAV: ExpectedNavItem[] = [
  { key: "home", href: "" },
  { key: "inbox", href: "/inbox" },
  { key: "upload", href: "/upload" },
  { key: "calendar", href: "/calendar" },
  { key: "monthly", href: "/monthly" },
  { key: "invoices", href: "/invoices" },
  { key: "documents", href: "/documents" },
  { key: "movements", href: "/movements" },
  { key: "bank", href: "/bank" },
  { key: "sales", href: "/sales" },
  { key: "contacts", href: "/contacts" },
  { key: "payroll", href: "/payroll" },
  { key: "gst", href: "/gst" },
  { key: "year", href: "/year" },
  { key: "year-end", href: "/year-end" },
  { key: "filings", href: "/filings" },
  { key: "reports", href: "/reports" },
  { key: "ledger", href: "/ledger" },
  { key: "activity", href: "/activity" },
  { key: "profile", href: "/profile" },
  { key: "settings", href: "/settings/members" },
  { key: "requests", href: "/members" },
  { key: "projects", href: "/projects" },
];
