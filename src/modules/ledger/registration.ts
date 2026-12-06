import { emptyRegistration, type Registration } from "../registry/contract";
import { createLedgerCloseChecks } from "./close-checks";
import { runtimeLedgerDeps } from "./ledger-deps";
import { handleLedgerEvent } from "./ledger-posting";

/** Handlers read the runtime dependencies when an event arrives, never at import: this file is loaded by the registry. */
export const registration: Registration = {
  ...emptyRegistration(),
  navItems: [{ key: "ledger", href: "/ledger", labelKey: "ledger.nav.ledger", icon: "documents", order: 50, mobile: false, visible: () => true }],
  eventHandlers: [async (event) => handleLedgerEvent(await runtimeLedgerDeps(), event)],
  closeChecks: createLedgerCloseChecks(runtimeLedgerDeps),
};
