import { randomUUID } from "node:crypto";

import type { BusinessId, UserId } from "../tenancy/types";
import type { AllowancePool, Asset, AssetEvent, YearEndAnswer } from "./types";

export interface SaveAnswerInput {
  businessId: BusinessId;
  financialYearId: string;
  questionKey: string;
  answer: unknown;
  note?: string | null;
  sha256?: string | null;
  answeredBy: UserId | null;
  answeredAt?: string;
}

export interface YearEndRepository {
  listAssets(businessId: BusinessId): Promise<Asset[]>;
  findAsset(businessId: BusinessId, assetId: string): Promise<Asset | null>;
  /** Insert or update by id. */
  saveAsset(asset: Asset): Promise<Asset>;
  listAssetEvents(businessId: BusinessId, assetId?: string): Promise<AssetEvent[]>;
  /** Insert or update by id. */
  saveAssetEvent(event: AssetEvent): Promise<AssetEvent>;
  listPools(businessId: BusinessId, financialYearId: string): Promise<AllowancePool[]>;
  /** Insert or update by (business, year, pool key); the stored id is kept. */
  savePool(pool: Omit<AllowancePool, "id"> & { id?: string }): Promise<AllowancePool>;
  getAnswer(businessId: BusinessId, financialYearId: string, questionKey: string): Promise<YearEndAnswer | null>;
  listAnswers(businessId: BusinessId, financialYearId: string): Promise<YearEndAnswer[]>;
  /** Insert or replace by (business, year, key); a replaced answer is valid again. */
  saveAnswer(input: SaveAnswerInput): Promise<YearEndAnswer>;
  /** Stamps `invalidatedAt`; a missing answer is left alone. */
  invalidateAnswer(businessId: BusinessId, financialYearId: string, questionKey: string, at: string): Promise<void>;
}

const copy = <T>(value: T): T => structuredClone(value);

export function createMemoryYearEndRepository(): YearEndRepository {
  const assets = new Map<string, Asset>();
  const events = new Map<string, AssetEvent>();
  const pools = new Map<string, AllowancePool>();
  const answers = new Map<string, YearEndAnswer>();
  const poolKey = (businessId: string, yearId: string, key: string) => JSON.stringify([businessId, yearId, key]);
  // The repository is shared by every business of a memory-mode server, so an asset is found by business and id together.
  const assetKey = (businessId: string, assetId: string) => JSON.stringify([businessId, assetId]);
  const answerKey = poolKey;

  return {
    async listAssets(businessId) {
      return [...assets.values()].filter((asset) => asset.businessId === businessId).sort((a, b) => a.acquiredOn.localeCompare(b.acquiredOn) || a.id.localeCompare(b.id)).map(copy);
    },
    async findAsset(businessId, assetId) {
      const asset = assets.get(assetKey(businessId, assetId));
      return asset ? copy(asset) : null;
    },
    async saveAsset(asset) {
      assets.set(assetKey(asset.businessId, asset.id), copy(asset));
      return copy(asset);
    },
    async listAssetEvents(businessId, assetId) {
      return [...events.values()].filter((event) => event.businessId === businessId && (!assetId || event.assetId === assetId)).sort((a, b) => a.eventDate.localeCompare(b.eventDate) || a.id.localeCompare(b.id)).map(copy);
    },
    async saveAssetEvent(event) {
      if (!assets.has(assetKey(event.businessId, event.assetId))) throw new Error("Unknown asset.");
      events.set(event.id, copy(event));
      return copy(event);
    },
    async listPools(businessId, financialYearId) {
      return [...pools.values()].filter((pool) => pool.businessId === businessId && pool.financialYearId === financialYearId).sort((a, b) => a.poolKey.localeCompare(b.poolKey)).map(copy);
    },
    async savePool(input) {
      const key = poolKey(input.businessId, input.financialYearId, input.poolKey);
      const existing = pools.get(key);
      const stored: AllowancePool = { ...input, id: existing?.id ?? input.id ?? randomUUID() };
      pools.set(key, copy(stored));
      return copy(stored);
    },
    async getAnswer(businessId, financialYearId, questionKey) {
      const found = answers.get(answerKey(businessId, financialYearId, questionKey));
      return found ? copy(found) : null;
    },
    async listAnswers(businessId, financialYearId) {
      return [...answers.values()].filter((answer) => answer.businessId === businessId && answer.financialYearId === financialYearId).sort((a, b) => a.questionKey.localeCompare(b.questionKey)).map(copy);
    },
    async saveAnswer(input) {
      const key = answerKey(input.businessId, input.financialYearId, input.questionKey);
      const existing = answers.get(key);
      const stored: YearEndAnswer = {
        id: existing?.id ?? randomUUID(),
        businessId: input.businessId,
        financialYearId: input.financialYearId,
        questionKey: input.questionKey,
        answer: copy(input.answer ?? null),
        note: input.note ?? null,
        sha256: input.sha256 ?? null,
        answeredBy: input.answeredBy,
        answeredAt: input.answeredAt ?? new Date().toISOString(),
        invalidatedAt: null,
      };
      answers.set(key, stored);
      return copy(stored);
    },
    async invalidateAnswer(businessId, financialYearId, questionKey, at) {
      const key = answerKey(businessId, financialYearId, questionKey);
      const existing = answers.get(key);
      if (existing) answers.set(key, { ...existing, invalidatedAt: at });
    },
  };
}

export { createPostgresYearEndRepository } from "./postgres-repository";
