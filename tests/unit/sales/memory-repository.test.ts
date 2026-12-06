import { randomUUID } from "node:crypto";

import { createMemorySalesRepository } from "../../../src/modules/sales/memory-repository";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import { describeSalesRepositoryContract } from "./repository-contract";

describeSalesRepositoryContract("memory", async () => ({
  repository: createMemorySalesRepository(),
  businessId: randomUUID() as BusinessId,
  otherBusinessId: randomUUID() as BusinessId,
}));
