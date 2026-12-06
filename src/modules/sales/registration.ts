import { getPersistenceContext } from "../persistence/repository-factory";
import { emptyRegistration, type Registration } from "../registry/contract";
import { createSalesInboxSource, createUnpaidCustomersCheck } from "./checks";
import { salesDependenciesFrom } from "./context";
import { createSalesOpenItemSources } from "./open-items";

/** The runtime wiring: the dependencies come from the running persistence context at the time of each call. */
const runtime = () => salesDependenciesFrom(getPersistenceContext());

export const registration: Registration = {
  ...emptyRegistration(),
  openItemSources: createSalesOpenItemSources(runtime),
  closeChecks: [createUnpaidCustomersCheck(runtime)],
  inboxSources: [createSalesInboxSource(runtime)],
  navItems: [{
    key: "sales",
    href: "/sales",
    labelKey: "sales.nav.sales",
    icon: "M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6",
    order: 40,
    mobile: false,
    visible: () => true,
  }],
};
