import { dueWithin, withoutTaxDates, type TaxDate, type TaxDates } from "../filings/tax-dates";
import type { Pending, PendingAlert } from "./pending";

/** A tax date this near is shown among the notices. */
const SOON_DAYS = 14;

export interface ReviewList {
  notices: PendingAlert[];
  soon: TaxDate[];
  /** Everything on the page but what is overdue. */
  rest: number;
  /** The menu's number comes from the API and may differ by a few: then no title gives one. */
  sameAsMenu: boolean;
}

/** What «To review» shows, and Home counts: the API's list with its tax dates taken from the one reading of them. */
export function reviewList({ totals, alerts }: Pick<Pending, "totals" | "alerts">, dates: TaxDates | null): ReviewList {
  const known = dates?.setup.done ? dates : null;
  const notices = known ? withoutTaxDates(alerts, known) : alerts;
  const soon = known ? dueWithin(known, SOON_DAYS) : [];
  const rest = totals.total - alerts.length + notices.length + soon.length;
  return { notices, soon, rest, sameAsMenu: rest + (known?.overdue.length ?? 0) === totals.total };
}

/** Nothing late, nothing left to say about the past, and the dates are really known. */
export const datesInOrder = (dates: TaxDates | null): boolean =>
  dates !== null && dates.setup.done && dates.setup.dates === "known" && dates.overdue.length === 0 && dates.before.length === 0;
