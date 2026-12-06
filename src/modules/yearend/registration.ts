import { emptyRegistration, type Registration } from "../registry/contract";
import { createYearEndCloseChecks } from "./close-checks";
import { createOpeningItemSource } from "./opening-position";
import { createPurchaseAssetHandler } from "./purchase-assets";
import { runtimeYearEndDeps } from "./runtime";
import { getPersistenceContext } from "../persistence/repository-factory";

export const registration: Registration = {
  ...emptyRegistration(),
  eventHandlers: [createPurchaseAssetHandler(() => {
    const persistence = getPersistenceContext();
    return { invoices: persistence.invoiceRepository, codings: persistence.invoiceCodingRepository, yearEnd: runtimeYearEndDeps };
  })],
  closeChecks: createYearEndCloseChecks(runtimeYearEndDeps),
  openItemSources: [createOpeningItemSource(runtimeYearEndDeps)],
  navItems: [
    { key: "year-end", href: "/year-end", labelKey: "yearend.nav.yearEnd", icon: "year", order: 70, mobile: false, visible: () => true },
  ],
};
