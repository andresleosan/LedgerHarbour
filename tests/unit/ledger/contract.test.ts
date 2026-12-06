import { describeLedgerStoreContract } from "../../helpers/ledger-store-contract";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";

describeLedgerStoreContract("memory", async () => ({
  store: createMemoryLedgerStore(),
  businessId: "business-ledger-contract" as BusinessId,
  actorId: "user-ledger-contract" as UserId,
}));
