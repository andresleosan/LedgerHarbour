import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";

import type { Database } from "../../db/client";
import { allowancePools, assetEvents, assets, yearEndAnswers } from "../../db/schema";
import { databaseForOperation } from "../../db/transaction-scope";
import { formatPence, parsePounds } from "../accounting/money";
import type { BusinessId, UserId } from "../tenancy/types";
import type { YearEndRepository } from "./repository";
import type { AllowancePool, Asset, AssetEvent, AssetEventType, YearEndAnswer } from "./types";

function omit<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

const pence = (value: string | null): number => (value === null ? 0 : parsePounds(value));
const percent = (value: string | number | null): number | null => (value === null ? null : Number(value));
const isoOf = (value: Date): string => value.toISOString();

function toAsset(row: typeof assets.$inferSelect): Asset {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    description: row.description,
    acquiredOn: row.acquiredOn,
    costPence: pence(row.cost),
    poolKey: row.poolKey,
    isCar: row.isCar,
    privateUsePercent: Number(row.privateUsePercent),
    depreciationRatePercent: percent(row.depreciationRate),
    sourceInvoiceId: row.sourceInvoiceId,
    disposedOn: row.disposedOn,
    disposalProceedsPence: row.disposalProceeds === null ? null : pence(row.disposalProceeds),
  };
}

function toEvent(row: typeof assetEvents.$inferSelect): AssetEvent {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    assetId: row.assetId,
    eventType: row.eventType as AssetEventType,
    eventDate: row.eventDate,
    amountPence: pence(row.amount),
    journalEntryId: row.journalEntryId,
    note: row.note,
  };
}

function toPool(row: typeof allowancePools.$inferSelect): AllowancePool {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    financialYearId: row.financialYearId,
    poolKey: row.poolKey,
    label: row.label,
    broughtForwardPence: pence(row.broughtForward),
    additionsPence: pence(row.additions),
    disposalProceedsPence: pence(row.disposalProceeds),
    allowanceClaimedPence: pence(row.allowanceClaimed),
    balancingChargePence: pence(row.balancingCharge),
    carriedForwardPence: pence(row.carriedForward),
  };
}

function toAnswer(row: typeof yearEndAnswers.$inferSelect): YearEndAnswer {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    financialYearId: row.financialYearId,
    questionKey: row.questionKey,
    answer: row.answer ?? null,
    note: row.note,
    sha256: row.sha256,
    answeredBy: row.answeredBy as UserId | null,
    answeredAt: isoOf(row.answeredAt),
    invalidatedAt: row.invalidatedAt ? isoOf(row.invalidatedAt) : null,
  };
}

export function createPostgresYearEndRepository(database: Database): YearEndRepository {
  return {
    async listAssets(businessId) {
      const rows = await databaseForOperation(database).select().from(assets).where(eq(assets.businessId, businessId)).orderBy(asc(assets.acquiredOn), asc(assets.id));
      return rows.map(toAsset);
    },
    async findAsset(businessId, assetId) {
      const [row] = await databaseForOperation(database).select().from(assets).where(and(eq(assets.businessId, businessId), eq(assets.id, assetId)));
      return row ? toAsset(row) : null;
    },
    async saveAsset(asset) {
      const values = {
        id: asset.id,
        businessId: asset.businessId,
        description: asset.description,
        acquiredOn: asset.acquiredOn,
        cost: formatPence(asset.costPence),
        poolKey: asset.poolKey,
        isCar: asset.isCar,
        privateUsePercent: asset.privateUsePercent.toFixed(2),
        depreciationRate: asset.depreciationRatePercent === null ? null : asset.depreciationRatePercent.toFixed(4),
        sourceInvoiceId: asset.sourceInvoiceId,
        disposedOn: asset.disposedOn,
        disposalProceeds: asset.disposalProceedsPence === null ? null : formatPence(asset.disposalProceedsPence),
      };
      const changes = omit(values, "id", "businessId");
      const [row] = await databaseForOperation(database).insert(assets).values(values)
        .onConflictDoUpdate({ target: assets.id, set: { ...changes, updatedAt: new Date() }, setWhere: eq(assets.businessId, asset.businessId) })
        .returning();
      if (!row) throw new Error("Asset belongs to another business.");
      return toAsset(row);
    },
    async listAssetEvents(businessId, assetId) {
      const where = assetId ? and(eq(assetEvents.businessId, businessId), eq(assetEvents.assetId, assetId)) : eq(assetEvents.businessId, businessId);
      const rows = await databaseForOperation(database).select().from(assetEvents).where(where).orderBy(asc(assetEvents.eventDate), asc(assetEvents.id));
      return rows.map(toEvent);
    },
    async saveAssetEvent(event) {
      const values = {
        id: event.id,
        businessId: event.businessId,
        assetId: event.assetId,
        eventType: event.eventType,
        eventDate: event.eventDate,
        amount: formatPence(event.amountPence),
        journalEntryId: event.journalEntryId,
        note: event.note,
      };
      const changes = omit(values, "id", "businessId", "assetId");
      const [row] = await databaseForOperation(database).insert(assetEvents).values(values)
        .onConflictDoUpdate({ target: assetEvents.id, set: changes, setWhere: eq(assetEvents.businessId, event.businessId) })
        .returning();
      if (!row) throw new Error("Asset event belongs to another business.");
      return toEvent(row);
    },
    async listPools(businessId, financialYearId) {
      const rows = await databaseForOperation(database).select().from(allowancePools)
        .where(and(eq(allowancePools.businessId, businessId), eq(allowancePools.financialYearId, financialYearId))).orderBy(asc(allowancePools.poolKey));
      return rows.map(toPool);
    },
    async savePool(pool) {
      const values = {
        id: pool.id ?? randomUUID(),
        businessId: pool.businessId,
        financialYearId: pool.financialYearId,
        poolKey: pool.poolKey,
        label: pool.label,
        broughtForward: formatPence(pool.broughtForwardPence),
        additions: formatPence(pool.additionsPence),
        disposalProceeds: formatPence(pool.disposalProceedsPence),
        allowanceClaimed: formatPence(pool.allowanceClaimedPence),
        balancingCharge: formatPence(pool.balancingChargePence),
        carriedForward: formatPence(pool.carriedForwardPence),
      };
      const changes = omit(values, "id", "businessId", "financialYearId", "poolKey");
      const [row] = await databaseForOperation(database).insert(allowancePools).values(values)
        .onConflictDoUpdate({ target: [allowancePools.businessId, allowancePools.financialYearId, allowancePools.poolKey], set: { ...changes, updatedAt: new Date() } })
        .returning();
      return toPool(row);
    },
    async getAnswer(businessId, financialYearId, questionKey) {
      const [row] = await databaseForOperation(database).select().from(yearEndAnswers).where(and(
        eq(yearEndAnswers.businessId, businessId), eq(yearEndAnswers.financialYearId, financialYearId), eq(yearEndAnswers.questionKey, questionKey)));
      return row ? toAnswer(row) : null;
    },
    async listAnswers(businessId, financialYearId) {
      const rows = await databaseForOperation(database).select().from(yearEndAnswers)
        .where(and(eq(yearEndAnswers.businessId, businessId), eq(yearEndAnswers.financialYearId, financialYearId))).orderBy(asc(yearEndAnswers.questionKey));
      return rows.map(toAnswer);
    },
    async saveAnswer(input) {
      const answeredAt = input.answeredAt ? new Date(input.answeredAt) : new Date();
      const values = {
        id: randomUUID(),
        businessId: input.businessId,
        financialYearId: input.financialYearId,
        questionKey: input.questionKey,
        answer: input.answer ?? null,
        note: input.note ?? null,
        sha256: input.sha256 ?? null,
        answeredBy: input.answeredBy,
        answeredAt,
        invalidatedAt: null,
      };
      const [row] = await databaseForOperation(database).insert(yearEndAnswers).values(values)
        .onConflictDoUpdate({
          target: [yearEndAnswers.businessId, yearEndAnswers.financialYearId, yearEndAnswers.questionKey],
          set: { answer: values.answer, note: values.note, sha256: values.sha256, answeredBy: values.answeredBy, answeredAt, invalidatedAt: null },
        })
        .returning();
      return toAnswer(row);
    },
    async invalidateAnswer(businessId, financialYearId, questionKey, at) {
      await databaseForOperation(database).update(yearEndAnswers).set({ invalidatedAt: new Date(at) }).where(and(
        eq(yearEndAnswers.businessId, businessId), eq(yearEndAnswers.financialYearId, financialYearId), eq(yearEndAnswers.questionKey, questionKey)));
    },
  };
}
