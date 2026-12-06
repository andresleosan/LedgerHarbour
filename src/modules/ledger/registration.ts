import { emptyRegistration, type Registration } from "../registry/contract";
import { createLedgerCloseChecks } from "./close-checks";
import { runtimeLedgerDeps } from "./ledger-deps";
import { handleLedgerEvent } from "./ledger-posting";

/** Handlers read the runtime dependencies when an event arrives, never at import: this file is loaded by the registry. */
export const registration: Registration = {
  ...emptyRegistration(),
  eventHandlers: [async (event) => handleLedgerEvent(await runtimeLedgerDeps(), event)],
  closeChecks: createLedgerCloseChecks(runtimeLedgerDeps),
};
