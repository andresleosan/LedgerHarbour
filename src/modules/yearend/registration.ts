import { emptyRegistration, type Registration } from "../registry/contract";
import { createYearEndCloseChecks } from "./close-checks";
import { createOpeningItemSource } from "./opening-position";
import { runtimeYearEndDeps } from "./runtime";

export const registration: Registration = {
  ...emptyRegistration(),
  closeChecks: createYearEndCloseChecks(runtimeYearEndDeps),
  openItemSources: [createOpeningItemSource(runtimeYearEndDeps)],
  navItems: [
    { key: "year-end", href: "/year-end", labelKey: "yearend.nav.yearEnd", icon: "year", order: 70, mobile: false, visible: () => true },
  ],
};
