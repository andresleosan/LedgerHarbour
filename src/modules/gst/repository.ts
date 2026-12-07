import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";

import type { Database } from "../../db/client";
import { gstAdjustments } from "../../db/schema";
import { formatPence, parsePounds } from "../accounting/money";
import { DuplicateClientKeyError } from "../shared/client-key";
import type { BusinessId, UserId } from "../tenancy/types";

export type GstAdjustmentRoute = "current_return" | "revenue_jersey";

/** A correction to a filed return (GST-8): carried to the current return, or reported to Revenue Jersey. */
export interface GstAdjustment {
  id: string;
  businessId: BusinessId;
  originalPeriodFrom: string;
  originalPeriodTo: string;
  description: string;
  /** Signed pence: above zero means more GST is payable than was filed. */
  gstEffectPence: number;
  box: number | null;
  route: GstAdjustmentRoute;
  carriedPeriodFrom: string | null;
  carriedPeriodTo: string | null;
  disclosure: Record<string, unknown>;
  reportedOn: string | null;
  journalEntryId: string | null;
  /** The client key the correction was recorded with; absent when the request carried none. */
  clientKey?: string | null;
  createdBy: UserId | null;
  createdAt: string;
}
export type NewGstAdjustment = Omit<GstAdjustment, "id" | "createdAt" | "reportedOn"> & { id?: string };

export interface GstRepository {
  add(adjustment: NewGstAdjustment): Promise<GstAdjustment>;
  /** The correction a request with this client key made, or null. */
  findByClientKey(businessId: BusinessId, clientKey: string): Promise<GstAdjustment | null>;
  list(businessId: BusinessId, filter?: { route?: GstAdjustmentRoute }): Promise<GstAdjustment[]>;
  /** Marks a Revenue Jersey item as reported on `date`; returns null when it is not one of the business's. */
  markReported(businessId: BusinessId, id: string, date: string): Promise<GstAdjustment | null>;
}

export function createMemoryGstRepository(): GstRepository {
  const rows: GstAdjustment[] = [];
  const copy = (row: GstAdjustment): GstAdjustment => ({ ...row, disclosure: structuredClone(row.disclosure) });
  return {
    async add(adjustment) {
      if (adjustment.clientKey && rows.some((row) => row.businessId === adjustment.businessId && row.clientKey === adjustment.clientKey)) throw new DuplicateClientKeyError();
      const row: GstAdjustment = { ...adjustment, id: adjustment.id ?? randomUUID(), reportedOn: null, createdAt: new Date().toISOString(), disclosure: structuredClone(adjustment.disclosure) };
      rows.push(row);
      return copy(row);
    },
    async findByClientKey(businessId, clientKey) {
      const row = rows.find((candidate) => candidate.businessId === businessId && candidate.clientKey === clientKey);
      return row ? copy(row) : null;
    },
    async list(businessId, filter = {}) {
      return rows.filter((row) => row.businessId === businessId && (!filter.route || row.route === filter.route)).map(copy);
    },
    async markReported(businessId, id, date) {
      const row = rows.find((candidate) => candidate.businessId === businessId && candidate.id === id && candidate.route === "revenue_jersey");
      if (!row) return null;
      row.reportedOn = date;
      return copy(row);
    },
  };
}

function mapRow(row: typeof gstAdjustments.$inferSelect): GstAdjustment {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    originalPeriodFrom: row.originalPeriodFrom,
    originalPeriodTo: row.originalPeriodTo,
    description: row.description,
    gstEffectPence: parsePounds(row.gstEffect),
    box: row.box,
    route: row.route as GstAdjustmentRoute,
    carriedPeriodFrom: row.carriedPeriodFrom,
    carriedPeriodTo: row.carriedPeriodTo,
    disclosure: (row.disclosure ?? {}) as Record<string, unknown>,
    reportedOn: row.reportedOn,
    journalEntryId: row.journalEntryId,
    ...(row.clientKey ? { clientKey: row.clientKey } : {}),
    createdBy: row.createdBy as UserId | null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createPostgresGstRepository(database: Database): GstRepository {
  return {
    async add(adjustment) {
      const [row] = await database.insert(gstAdjustments).values({
        id: adjustment.id ?? randomUUID(),
        businessId: adjustment.businessId,
        originalPeriodFrom: adjustment.originalPeriodFrom,
        originalPeriodTo: adjustment.originalPeriodTo,
        description: adjustment.description,
        gstEffect: formatPence(adjustment.gstEffectPence),
        box: adjustment.box,
        route: adjustment.route,
        carriedPeriodFrom: adjustment.carriedPeriodFrom,
        carriedPeriodTo: adjustment.carriedPeriodTo,
        disclosure: adjustment.disclosure,
        journalEntryId: adjustment.journalEntryId,
        clientKey: adjustment.clientKey ?? null,
        createdBy: adjustment.createdBy,
      }).returning();
      return mapRow(row!);
    },
    async findByClientKey(businessId, clientKey) {
      const [row] = await database.select().from(gstAdjustments).where(and(eq(gstAdjustments.businessId, businessId), eq(gstAdjustments.clientKey, clientKey)));
      return row ? mapRow(row) : null;
    },
    async list(businessId, filter = {}) {
      const where = filter.route ? and(eq(gstAdjustments.businessId, businessId), eq(gstAdjustments.route, filter.route)) : eq(gstAdjustments.businessId, businessId);
      return (await database.select().from(gstAdjustments).where(where).orderBy(asc(gstAdjustments.createdAt), asc(gstAdjustments.id))).map(mapRow);
    },
    async markReported(businessId, id, date) {
      const [row] = await database.update(gstAdjustments).set({ reportedOn: date })
        .where(and(eq(gstAdjustments.businessId, businessId), eq(gstAdjustments.id, id), eq(gstAdjustments.route, "revenue_jersey"))).returning();
      return row ? mapRow(row) : null;
    },
  };
}
