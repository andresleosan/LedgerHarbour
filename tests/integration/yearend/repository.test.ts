import { describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import type { Asset } from "../../../src/modules/yearend/types";
import { syntheticBusiness } from "../../helpers/synthetic-books";

const asset = (businessId: Asset["businessId"], overrides: Partial<Asset> = {}): Asset => ({
  id: "asset-1", businessId, description: "Oven", acquiredOn: "2026-03-01", costPence: 123_456, poolKey: "general", isCar: false,
  privateUsePercent: 0, depreciationRatePercent: 20, sourceInvoiceId: null, disposedOn: null, disposalProceedsPence: null, ...overrides,
});

function describeRepository(name: string, create: () => Promise<{ persistence: PersistenceContext; close: () => Promise<void> }>) {
  describe(`year end repository: ${name}`, () => {
    it("stores assets, events, pools and answers and keeps businesses apart", async () => {
      const { persistence, close } = await create();
      try {
        const repository = persistence.yearEndRepository;
        const a = await syntheticBusiness("S1", persistence);
        const b = await syntheticBusiness("S1", persistence);

        await repository.saveAsset(asset(a.businessId));
        await repository.saveAsset(asset(a.businessId, { description: "Oven (renamed)", disposedOn: "2026-09-01", disposalProceedsPence: 50_000 }));
        expect(await repository.listAssets(a.businessId)).toEqual([asset(a.businessId, { description: "Oven (renamed)", disposedOn: "2026-09-01", disposalProceedsPence: 50_000 })]);
        expect(await repository.listAssets(b.businessId)).toEqual([]);
        expect(await repository.findAsset(b.businessId, "asset-1")).toBeNull();

        await repository.saveAssetEvent({ id: "event-1", businessId: a.businessId, assetId: "asset-1", eventType: "depreciation", eventDate: "2026-12-31", amountPence: 24_691, journalEntryId: null, note: null });
        expect(await repository.listAssetEvents(a.businessId, "asset-1")).toHaveLength(1);
        expect(await repository.listAssetEvents(b.businessId)).toEqual([]);

        const first = await repository.savePool({ businessId: a.businessId, financialYearId: a.yearId, poolKey: "general", label: "General pool", broughtForwardPence: 1_000_000, additionsPence: 0, disposalProceedsPence: 0, allowanceClaimedPence: 0, balancingChargePence: 0, carriedForwardPence: 1_000_000 });
        const second = await repository.savePool({ ...first, allowanceClaimedPence: 250_000, carriedForwardPence: 750_000 });
        expect(second.id).toBe(first.id);
        expect(await repository.listPools(a.businessId, a.yearId)).toEqual([second]);

        const saved = await repository.saveAnswer({ businessId: a.businessId, financialYearId: a.yearId, questionKey: "stock", answer: { closingPence: 600_000 }, answeredBy: a.ownerId });
        expect(saved.answer).toEqual({ closingPence: 600_000 });
        await repository.invalidateAnswer(a.businessId, a.yearId, "stock", "2027-01-05T10:00:00.000Z");
        expect((await repository.getAnswer(a.businessId, a.yearId, "stock"))?.invalidatedAt).toBe("2027-01-05T10:00:00.000Z");
        const replaced = await repository.saveAnswer({ businessId: a.businessId, financialYearId: a.yearId, questionKey: "stock", answer: { closingPence: 700_000 }, sha256: "a".repeat(64), answeredBy: a.ownerId });
        expect(replaced).toMatchObject({ id: saved.id, invalidatedAt: null, sha256: "a".repeat(64), answer: { closingPence: 700_000 } });
        expect(await repository.getAnswer(b.businessId, b.yearId, "stock")).toBeNull();
        expect(await repository.listAnswers(a.businessId, a.yearId)).toHaveLength(1);
      } finally {
        await close();
      }
    }, 60_000);
  });
}

describeRepository("memory", async () => ({ persistence: createPersistenceContext({ mode: "memory" }), close: async () => {} }));
describeRepository("postgres", async () => {
  const database = await createTestDatabase();
  return { persistence: createPersistenceContext({ mode: "postgres", database: database.db }), close: database.close };
});
