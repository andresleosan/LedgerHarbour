import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, getTableColumns, ne, sql } from "drizzle-orm";

import type { Database } from "../../db/client";
import { distributions, filingPacks } from "../../db/schema";
import { formatPence, parsePounds } from "../accounting/money";
import type { Rule } from "../rules";
import type { BusinessId, UserId } from "../tenancy/types";
import type { PackFigure, PackKind, StoredPack } from "./types";

/** What a build stores. The framework sets the version and the link to the version before it. */
export interface NewPack {
  businessId: BusinessId;
  kind: PackKind;
  periodKey: string;
  version: number;
  previousPackId: string | null;
  obligationPeriodId: string | null;
  financialYearId: string | null;
  figures: PackFigure[];
  pdf: Uint8Array;
  csv: string;
  sha256: string;
  ruleRows: Rule[];
  evidenceIds: string[];
  officialUrl: string | null;
  payByDate: string | null;
  payPence: number | null;
  builtBy: UserId;
}

/** What a draft may change in place: nothing else is ever rewritten. */
export type DraftChanges = Pick<NewPack, "figures" | "pdf" | "csv" | "sha256" | "ruleRows" | "evidenceIds" | "officialUrl" | "payByDate" | "payPence" | "financialYearId" | "obligationPeriodId" | "builtBy">;

/** FIL-6: a distribution is recorded, never computed (decision D11). */
export interface Distribution {
  id: string;
  businessId: BusinessId;
  date: string;
  shareholderName: string;
  amountPence: number;
  voucherDocumentId: string | null;
  notes: string | null;
  createdBy: UserId | null;
  createdAt: string;
}
export type NewDistribution = Omit<Distribution, "id" | "createdAt">;

export interface FilingRepository {
  insertPack(pack: NewPack): Promise<StoredPack>;
  /** Rewrites a draft; an approved or invalid pack is left alone and null is returned. */
  updateDraft(businessId: BusinessId, packId: string, changes: DraftChanges): Promise<StoredPack | null>;
  /** Draft to approved; null when the pack is not a draft. */
  approve(businessId: BusinessId, packId: string, approvedBy: UserId, approvedAt: string): Promise<StoredPack | null>;
  /** Any pack that is not invalid yet becomes invalid, keeping what was approved. */
  markInvalid(businessId: BusinessId, packId: string, reason: string, at: string): Promise<void>;
  /** The same for every pack built on a financial year. */
  invalidateForYear(businessId: BusinessId, financialYearId: string, reason: string, at: string): Promise<void>;
  findPack(businessId: BusinessId, packId: string): Promise<StoredPack | null>;
  /** The highest version of a kind and period, or null. */
  latestVersion(businessId: BusinessId, kind: PackKind, periodKey: string): Promise<StoredPack | null>;
  /** Every pack of the business, newest first; a kind narrows it. */
  listPacks(businessId: BusinessId, filter?: { kind?: PackKind; financialYearId?: string }): Promise<StoredPack[]>;
  /** The same packs for a list, without bringing their files: `pdf` and `csv` are null when there is none, and empty otherwise. */
  listPackOutlines(businessId: BusinessId, filter?: { kind?: PackKind }): Promise<StoredPack[]>;
  addDistribution(distribution: NewDistribution): Promise<Distribution>;
  listDistributions(businessId: BusinessId, range?: { from: string; to: string }): Promise<Distribution[]>;
}

const copyPack = (pack: StoredPack): StoredPack => ({ ...pack, figures: structuredClone(pack.figures), ruleRows: structuredClone(pack.ruleRows), evidenceIds: [...pack.evidenceIds], pdf: pack.pdf ? new Uint8Array(pack.pdf) : null });

const newestFirst = (left: StoredPack, right: StoredPack) => right.createdAt.localeCompare(left.createdAt) || right.version - left.version;

export function createMemoryFilingRepository(): FilingRepository {
  const packs: StoredPack[] = [];
  const distributionRows: Distribution[] = [];
  const own = (businessId: string, packId: string) => packs.find((pack) => pack.businessId === businessId && pack.id === packId);
  let clock = 0;
  const stamp = () => new Date(Date.now() + clock++).toISOString();

  return {
    async insertPack(input) {
      if (packs.some((pack) => pack.businessId === input.businessId && pack.kind === input.kind && pack.periodKey === input.periodKey && pack.version === input.version)) {
        throw new Error("filing_packs_kind_period_version_unique");
      }
      const pack: StoredPack = {
        id: randomUUID(), businessId: input.businessId, kind: input.kind, periodKey: input.periodKey, version: input.version,
        previousPackId: input.previousPackId, obligationPeriodId: input.obligationPeriodId, financialYearId: input.financialYearId, status: "draft",
        figures: input.figures, pdf: input.pdf, csv: input.csv, sha256: input.sha256, ruleRows: input.ruleRows, evidenceIds: input.evidenceIds,
        officialUrl: input.officialUrl, payByDate: input.payByDate, payPence: input.payPence, builtBy: input.builtBy,
        approvedBy: null, approvedAt: null, invalidatedAt: null, invalidReason: null, createdAt: stamp(),
      };
      packs.push(copyPack(pack));
      return copyPack(pack);
    },
    async updateDraft(businessId, packId, changes) {
      const pack = own(businessId, packId);
      if (!pack || pack.status !== "draft") return null;
      Object.assign(pack, structuredClone({ ...changes, pdf: undefined }), { pdf: new Uint8Array(changes.pdf) });
      return copyPack(pack);
    },
    async approve(businessId, packId, approvedBy, approvedAt) {
      const pack = own(businessId, packId);
      if (!pack || pack.status !== "draft") return null;
      Object.assign(pack, { status: "approved", approvedBy, approvedAt });
      return copyPack(pack);
    },
    async markInvalid(businessId, packId, reason, at) {
      const pack = own(businessId, packId);
      if (pack && pack.status !== "invalid") Object.assign(pack, { status: "invalid", invalidatedAt: at, invalidReason: reason.slice(0, 500) });
    },
    async invalidateForYear(businessId, financialYearId, reason, at) {
      for (const pack of packs) {
        if (pack.businessId === businessId && pack.financialYearId === financialYearId && pack.status !== "invalid") Object.assign(pack, { status: "invalid", invalidatedAt: at, invalidReason: reason.slice(0, 500) });
      }
    },
    async findPack(businessId, packId) {
      const pack = own(businessId, packId);
      return pack ? copyPack(pack) : null;
    },
    async latestVersion(businessId, kind, periodKey) {
      const found = packs.filter((pack) => pack.businessId === businessId && pack.kind === kind && pack.periodKey === periodKey).sort((a, b) => b.version - a.version)[0];
      return found ? copyPack(found) : null;
    },
    async listPacks(businessId, filter = {}) {
      return packs
        .filter((pack) => pack.businessId === businessId && (!filter.kind || pack.kind === filter.kind) && (!filter.financialYearId || pack.financialYearId === filter.financialYearId))
        .sort(newestFirst)
        .map(copyPack);
    },
    async listPackOutlines(businessId, filter = {}) {
      return (await this.listPacks(businessId, filter)).map((pack) => ({ ...pack, pdf: pack.pdf && new Uint8Array(), csv: pack.csv === null ? null : "" }));
    },
    async addDistribution(distribution) {
      const row: Distribution = { ...distribution, id: randomUUID(), createdAt: stamp() };
      distributionRows.push({ ...row });
      return { ...row };
    },
    async listDistributions(businessId, range) {
      return distributionRows
        .filter((row) => row.businessId === businessId && (!range || (row.date >= range.from && row.date <= range.to)))
        .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
        .map((row) => ({ ...row }));
    },
  };
}

function mapPack(row: typeof filingPacks.$inferSelect): StoredPack {
  return {
    id: row.id,
    businessId: row.businessId,
    kind: row.packKind as PackKind,
    periodKey: row.periodKey,
    version: row.version,
    previousPackId: row.previousPackId,
    obligationPeriodId: row.obligationPeriodId,
    financialYearId: row.financialYearId,
    status: row.status as StoredPack["status"],
    figures: (row.figures ?? []) as PackFigure[],
    pdf: row.pdf ? new Uint8Array(row.pdf) : null,
    csv: row.csv,
    sha256: row.sha256,
    ruleRows: (row.ruleRows ?? []) as Rule[],
    evidenceIds: (row.evidenceIds ?? []) as string[],
    officialUrl: row.officialUrl,
    payByDate: row.payByDate,
    payPence: row.payAmount === null ? null : parsePounds(row.payAmount),
    builtBy: row.builtBy,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    invalidatedAt: row.invalidatedAt ? row.invalidatedAt.toISOString() : null,
    invalidReason: row.invalidReason,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapDistribution(row: typeof distributions.$inferSelect): Distribution {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    date: row.distributionDate,
    shareholderName: row.shareholderName,
    amountPence: parsePounds(row.amount),
    voucherDocumentId: row.voucherDocumentId,
    notes: row.notes,
    createdBy: row.createdBy as UserId | null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createPostgresFilingRepository(database: Database): FilingRepository {
  return {
    async insertPack(input) {
      const [row] = await database.insert(filingPacks).values({
        businessId: input.businessId, packKind: input.kind, periodKey: input.periodKey, version: input.version,
        previousPackId: input.previousPackId, obligationPeriodId: input.obligationPeriodId, financialYearId: input.financialYearId, status: "draft",
        figures: input.figures, pdf: input.pdf, csv: input.csv, sha256: input.sha256, ruleRows: input.ruleRows, evidenceIds: input.evidenceIds,
        officialUrl: input.officialUrl, payByDate: input.payByDate, payAmount: input.payPence === null ? null : formatPence(input.payPence), builtBy: input.builtBy,
      }).returning();
      return mapPack(row!);
    },
    async updateDraft(businessId, packId, changes) {
      const [row] = await database.update(filingPacks).set({
        figures: changes.figures, pdf: changes.pdf, csv: changes.csv, sha256: changes.sha256, ruleRows: changes.ruleRows, evidenceIds: changes.evidenceIds,
        officialUrl: changes.officialUrl, payByDate: changes.payByDate, payAmount: changes.payPence === null ? null : formatPence(changes.payPence),
        financialYearId: changes.financialYearId, obligationPeriodId: changes.obligationPeriodId, builtBy: changes.builtBy,
      }).where(and(eq(filingPacks.businessId, businessId), eq(filingPacks.id, packId), eq(filingPacks.status, "draft"))).returning();
      return row ? mapPack(row) : null;
    },
    async approve(businessId, packId, approvedBy, approvedAt) {
      const [row] = await database.update(filingPacks).set({ status: "approved", approvedBy, approvedAt: new Date(approvedAt) })
        .where(and(eq(filingPacks.businessId, businessId), eq(filingPacks.id, packId), eq(filingPacks.status, "draft"))).returning();
      return row ? mapPack(row) : null;
    },
    async markInvalid(businessId, packId, reason, at) {
      await database.update(filingPacks).set({ status: "invalid", invalidatedAt: new Date(at), invalidReason: reason.slice(0, 500) })
        .where(and(eq(filingPacks.businessId, businessId), eq(filingPacks.id, packId), ne(filingPacks.status, "invalid")));
    },
    async invalidateForYear(businessId, financialYearId, reason, at) {
      await database.update(filingPacks).set({ status: "invalid", invalidatedAt: new Date(at), invalidReason: reason.slice(0, 500) })
        .where(and(eq(filingPacks.businessId, businessId), eq(filingPacks.financialYearId, financialYearId), ne(filingPacks.status, "invalid")));
    },
    async findPack(businessId, packId) {
      const [row] = await database.select().from(filingPacks).where(and(eq(filingPacks.businessId, businessId), eq(filingPacks.id, packId))).limit(1);
      return row ? mapPack(row) : null;
    },
    async latestVersion(businessId, kind, periodKey) {
      const [row] = await database.select().from(filingPacks)
        .where(and(eq(filingPacks.businessId, businessId), eq(filingPacks.packKind, kind), eq(filingPacks.periodKey, periodKey)))
        .orderBy(desc(filingPacks.version)).limit(1);
      return row ? mapPack(row) : null;
    },
    async listPacks(businessId, filter = {}) {
      const conditions = [eq(filingPacks.businessId, businessId)];
      if (filter.kind) conditions.push(eq(filingPacks.packKind, filter.kind));
      if (filter.financialYearId) conditions.push(eq(filingPacks.financialYearId, filter.financialYearId));
      return (await database.select().from(filingPacks).where(and(...conditions)).orderBy(desc(filingPacks.createdAt), desc(filingPacks.version))).map(mapPack);
    },
    async listPackOutlines(businessId, filter = {}) {
      const { pdf, csv, ...columns } = getTableColumns(filingPacks);
      const rows = await database.select({ ...columns, hasPdf: sql<boolean>`${pdf} IS NOT NULL`, hasCsv: sql<boolean>`${csv} IS NOT NULL` }).from(filingPacks)
        .where(and(eq(filingPacks.businessId, businessId), filter.kind ? eq(filingPacks.packKind, filter.kind) : undefined))
        .orderBy(desc(filingPacks.createdAt), desc(filingPacks.version));
      return rows.map(({ hasPdf, hasCsv, ...row }) => mapPack({ ...row, pdf: hasPdf ? Buffer.alloc(0) : null, csv: hasCsv ? "" : null }));
    },
    async addDistribution(distribution) {
      const [row] = await database.insert(distributions).values({
        businessId: distribution.businessId, distributionDate: distribution.date, shareholderName: distribution.shareholderName,
        amount: formatPence(distribution.amountPence), voucherDocumentId: distribution.voucherDocumentId, notes: distribution.notes, createdBy: distribution.createdBy,
      }).returning();
      return mapDistribution(row!);
    },
    async listDistributions(businessId, range) {
      const rows = await database.select().from(distributions).where(eq(distributions.businessId, businessId)).orderBy(asc(distributions.distributionDate), asc(distributions.createdAt));
      return rows.map(mapDistribution).filter((row) => !range || (row.date >= range.from && row.date <= range.to));
    },
  };
}
