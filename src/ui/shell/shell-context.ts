import type { ShellNavItem } from "@/modules/registry/shell-nav";
import type { SupportedLocale } from "@/i18n/config";
import type { BusinessSummary } from "@/modules/tenancy/portfolio-service";

/** What every part of the shell needs to know about where the user is. Built once in AppShell. */
export interface ShellState {
  locale: SupportedLocale;
  pathname: string;
  hrefFor(path: string): string;
  businesses: readonly BusinessSummary[];
  activeBusiness: BusinessSummary | undefined;
  /** The path after /business/<id>, "" for the dashboard. */
  businessPath: string;
  tabs: ShellNavItem[];
  groups: Array<{ id: string; items: ShellNavItem[] }>;
  platformAdmin: boolean;
}
