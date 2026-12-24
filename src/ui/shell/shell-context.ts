import type { SupportedLocale } from "@/i18n/config";
import type { BusinessSummary } from "@/modules/tenancy/portfolio-service";
import type { NavPlace, NavSection } from "./nav-model";

/** What every part of the shell needs to know about where the user is. Built once in AppShell. */
export interface ShellState {
  locale: SupportedLocale;
  pathname: string;
  hrefFor(path: string): string;
  businesses: readonly BusinessSummary[];
  activeBusiness: BusinessSummary | undefined;
  /** The path after /business/<id>, "" for the dashboard. */
  businessPath: string;
  sections: NavSection[];
  place: NavPlace | null;
  /** What waits in "To review"; null while it is not known. */
  pending: number | null;
  /** Whether the person may change this business's books: who only reads is not offered Upload. */
  canEdit: boolean;
  platformAdmin: boolean;
}
