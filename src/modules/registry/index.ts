import { registration as bank } from "../bank/registration";
import { registration as experience } from "../experience/registration";
import { registration as filings } from "../filings/registration";
import { registration as gst } from "../gst/registration";
import { registration as ledger } from "../ledger/registration";
import { registration as payroll } from "../payroll/registration";
import { registration as profile } from "../profile/registration";
import { registration as purchases } from "../purchases/registration";
import { registration as reports } from "../reports/registration";
import { registration as sales } from "../sales/registration";
import { registration as yearend } from "../yearend/registration";
import type { NavItem, Registration } from "./contract";

/** The eleven registrations in registration order: producers first, consumers last. */
export const REGISTRATIONS: readonly Registration[] = [profile, ledger, purchases, bank, sales, gst, yearend, reports, payroll, filings, experience];

export function composeRegistrations(registrations: readonly Registration[]): Registration {
  return {
    eventHandlers: registrations.flatMap((entry) => entry.eventHandlers),
    openItemSources: registrations.flatMap((entry) => entry.openItemSources),
    closeChecks: registrations.flatMap((entry) => entry.closeChecks),
    inboxSources: registrations.flatMap((entry) => entry.inboxSources),
    navItems: registrations.flatMap((entry) => entry.navItems).sort((left, right) => left.order - right.order),
  };
}

export const registry: Registration = composeRegistrations(REGISTRATIONS);

export const MAX_MOBILE_NAV_ITEMS = 5;

/** What the shell renders: the items this profile may see, and the first five flagged for mobile. */
export function navFor(profile: Parameters<NavItem["visible"]>[0], source: Registration = registry): { all: NavItem[]; mobile: NavItem[] } {
  const all = source.navItems.filter((item) => item.visible(profile));
  return { all, mobile: all.filter((item) => item.mobile).slice(0, MAX_MOBILE_NAV_ITEMS) };
}
