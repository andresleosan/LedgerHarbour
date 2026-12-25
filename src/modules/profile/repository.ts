import { randomUUID } from "node:crypto";

import { and, asc, eq, gte, lte, sql } from "drizzle-orm";

import type { Database } from "../../db/client";
import { businessProfiles, obligationPeriods, obligations, profileFacts, remindersSent } from "../../db/schema";
import { databaseForOperation } from "../../db/transaction-scope";
import type { BusinessId, UserId } from "../tenancy/types";

import { IDENTIFIER_KINDS, type IdentifierKind } from "./identifier-kinds";

export { IDENTIFIER_KINDS, type IdentifierKind };

export const PERIOD_STATUSES = ["not_started", "books_incomplete", "ready_to_review", "approved", "filed", "paid"] as const;
export type PeriodStatus = (typeof PERIOD_STATUSES)[number];

export type ObligationFrequency = "annual" | "quarterly" | "monthly" | "one_off";

/** Legal form, year end and the identifier ciphertexts (never plain text). */
export interface StoredProfile {
  businessId: BusinessId;
  legalForm: "sole_trader" | "company" | "partnership";
  yearEnd: { month: number; day: number };
  identifiers: Record<IdentifierKind, string | null>;
  updatedAt: string;
}

export interface StoredFact {
  id: string;
  businessId: BusinessId;
  key: string;
  value: string;
  effectiveFrom: string;
  answeredBy: UserId | null;
  /** When this value was given: another answer for the same day starts it again. */
  createdAt: string;
}

/** What the generator says is due; stored once per (kind, periodKey). */
export interface PeriodSpec {
  kind: string;
  frequency: ObligationFrequency;
  periodKey: string;
  periodStart: string | null;
  periodEnd: string | null;
  dueDate: string;
}

export interface StoredPeriod extends PeriodSpec {
  id: string;
  businessId: BusinessId;
  status: PeriodStatus;
  approvedAt: string | null;
  filedOn: string | null;
  filedReference: string | null;
  filedDocumentId: string | null;
  paidOn: string | null;
  paidReference: string | null;
  paidDocumentId: string | null;
  updatedAt: string;
}

export type PeriodChanges = Partial<Pick<StoredPeriod, "status" | "approvedAt" | "filedOn" | "filedReference" | "filedDocumentId" | "paidOn" | "paidReference" | "paidDocumentId">>;

export interface ProfileRepository {
  findProfile(businessId: BusinessId): Promise<StoredProfile | null>;
  saveProfile(profile: StoredProfile): Promise<StoredProfile>;
  listFacts(businessId: BusinessId): Promise<StoredFact[]>;
  /** One row per (key, effectiveFrom): a second save of the same pair replaces the value. */
  saveFact(fact: { businessId: BusinessId; key: string; value: string; effectiveFrom: string; answeredBy: UserId | null }): Promise<StoredFact>;
  /** Creates the periods that do not exist yet; a period already stored keeps its status and dates once it left `not_started`. */
  syncPeriods(businessId: BusinessId, specs: readonly PeriodSpec[]): Promise<void>;
  listPeriods(businessId: BusinessId, range: { from: string; to: string }): Promise<StoredPeriod[]>;
  findPeriod(businessId: BusinessId, kind: string, periodKey: string): Promise<StoredPeriod | null>;
  updatePeriod(businessId: BusinessId, periodId: string, changes: PeriodChanges): Promise<StoredPeriod>;
  /** True when the reminder was recorded now, false when this period and lead time already had one. */
  recordReminder(businessId: BusinessId, periodId: string, leadDays: number, channel: "email" | "inbox"): Promise<boolean>;
  listReminders(businessId: BusinessId, periodId: string): Promise<Array<{ leadDays: number; channel: string }>>;
}

export function noIdentifiers(): Record<IdentifierKind, string | null> {
  return Object.fromEntries(IDENTIFIER_KINDS.map((kind) => [kind, null])) as Record<IdentifierKind, string | null>;
}

/** A stored period is reshaped by the generator only while nothing has happened to it. */
function canReshape(period: Pick<StoredPeriod, "status">): boolean {
  return period.status === "not_started";
}

export function createMemoryProfileRepository(): ProfileRepository {
  const profiles = new Map<string, StoredProfile>();
  const facts = new Map<string, StoredFact[]>();
  const periods = new Map<string, StoredPeriod[]>();
  const reminders = new Map<string, Array<{ leadDays: number; channel: string }>>();

  const periodsOf = (businessId: string) => {
    let list = periods.get(businessId);
    if (!list) periods.set(businessId, (list = []));
    return list;
  };

  return {
    async findProfile(businessId) {
      const stored = profiles.get(businessId);
      return stored ? structuredClone(stored) : null;
    },
    async saveProfile(profile) {
      const copy = structuredClone(profile);
      profiles.set(profile.businessId, copy);
      return structuredClone(copy);
    },
    async listFacts(businessId) {
      return structuredClone(facts.get(businessId) ?? []);
    },
    async saveFact(input) {
      const list = facts.get(input.businessId) ?? [];
      const existing = list.find((fact) => fact.key === input.key && fact.effectiveFrom === input.effectiveFrom);
      if (existing) {
        if (existing.value !== input.value) existing.createdAt = new Date().toISOString();
        existing.value = input.value;
        existing.answeredBy = input.answeredBy;
        return structuredClone(existing);
      }
      const fact: StoredFact = { id: randomUUID(), ...input, createdAt: new Date().toISOString() };
      list.push(fact);
      facts.set(input.businessId, list);
      return structuredClone(fact);
    },
    async syncPeriods(businessId, specs) {
      const list = periodsOf(businessId);
      const now = new Date().toISOString();
      for (const spec of specs) {
        const existing = list.find((period) => period.kind === spec.kind && period.periodKey === spec.periodKey);
        if (!existing) {
          list.push({ ...spec, id: randomUUID(), businessId, status: "not_started", approvedAt: null, filedOn: null, filedReference: null, filedDocumentId: null, paidOn: null, paidReference: null, paidDocumentId: null, updatedAt: now });
        } else if (canReshape(existing)) {
          Object.assign(existing, { frequency: spec.frequency, periodStart: spec.periodStart, periodEnd: spec.periodEnd, dueDate: spec.dueDate, updatedAt: now });
        }
      }
    },
    async listPeriods(businessId, range) {
      return structuredClone(
        periodsOf(businessId)
          .filter((period) => period.dueDate >= range.from && period.dueDate <= range.to)
          .sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.kind.localeCompare(right.kind) || left.periodKey.localeCompare(right.periodKey)),
      );
    },
    async findPeriod(businessId, kind, periodKey) {
      const found = periodsOf(businessId).find((period) => period.kind === kind && period.periodKey === periodKey);
      return found ? structuredClone(found) : null;
    },
    async updatePeriod(businessId, periodId, changes) {
      const found = periodsOf(businessId).find((period) => period.id === periodId);
      if (!found) throw new Error("PERIOD_NOT_FOUND");
      Object.assign(found, changes, { updatedAt: new Date().toISOString() });
      return structuredClone(found);
    },
    async recordReminder(businessId, periodId, leadDays, channel) {
      const key = `${businessId}:${periodId}`;
      const list = reminders.get(key) ?? [];
      if (list.some((entry) => entry.leadDays === leadDays)) return false;
      list.push({ leadDays, channel });
      reminders.set(key, list);
      return true;
    },
    async listReminders(businessId, periodId) {
      return structuredClone(reminders.get(`${businessId}:${periodId}`) ?? []);
    },
  };
}

const IDENTIFIER_COLUMNS = {
  tin: "tinEncrypted",
  gstNumber: "gstNumberEncrypted",
  socialSecurityNumber: "socialSecurityNumberEncrypted",
  employerReference: "employerReferenceEncrypted",
  businessLicenceReference: "businessLicenceReferenceEncrypted",
  jfscRegistrationNumber: "jfscRegistrationNumberEncrypted",
} as const satisfies Record<IdentifierKind, keyof typeof businessProfiles.$inferSelect>;

function mapProfile(row: typeof businessProfiles.$inferSelect): StoredProfile {
  return {
    businessId: row.businessId as BusinessId,
    legalForm: row.legalForm as StoredProfile["legalForm"],
    yearEnd: { month: row.yearEndMonth, day: row.yearEndDay },
    identifiers: Object.fromEntries(IDENTIFIER_KINDS.map((kind) => [kind, row[IDENTIFIER_COLUMNS[kind]]])) as StoredProfile["identifiers"],
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapFact(row: typeof profileFacts.$inferSelect): StoredFact {
  return { id: row.id, businessId: row.businessId as BusinessId, key: row.key, value: row.value, effectiveFrom: row.effectiveFrom, answeredBy: row.answeredBy as UserId | null, createdAt: row.createdAt.toISOString() };
}

type PeriodJoin = { obligation_periods: typeof obligationPeriods.$inferSelect; obligations: typeof obligations.$inferSelect };

function mapPeriod(row: PeriodJoin): StoredPeriod {
  const period = row.obligation_periods;
  return {
    id: period.id,
    businessId: period.businessId as BusinessId,
    kind: row.obligations.kind,
    frequency: row.obligations.frequency as ObligationFrequency,
    periodKey: period.periodKey,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    dueDate: period.dueDate,
    status: period.status as PeriodStatus,
    approvedAt: period.approvedAt?.toISOString() ?? null,
    filedOn: period.filedOn,
    filedReference: period.filedReference,
    filedDocumentId: period.filedDocumentId,
    paidOn: period.paidOn,
    paidReference: period.paidReference,
    paidDocumentId: period.paidDocumentId,
    updatedAt: period.updatedAt.toISOString(),
  };
}

export function createPostgresProfileRepository(database: Database): ProfileRepository {
  const db = () => databaseForOperation(database);

  async function findJoined(businessId: string, where: ReturnType<typeof and>) {
    const rows = await db()
      .select()
      .from(obligationPeriods)
      .innerJoin(obligations, and(eq(obligations.businessId, obligationPeriods.businessId), eq(obligations.id, obligationPeriods.obligationId)))
      .where(and(eq(obligationPeriods.businessId, businessId), where));
    return rows as PeriodJoin[];
  }

  return {
    async findProfile(businessId) {
      const [row] = await db().select().from(businessProfiles).where(eq(businessProfiles.businessId, businessId));
      return row ? mapProfile(row) : null;
    },
    async saveProfile(profile) {
      const values = {
        businessId: profile.businessId,
        legalForm: profile.legalForm,
        yearEndMonth: profile.yearEnd.month,
        yearEndDay: profile.yearEnd.day,
        ...Object.fromEntries(IDENTIFIER_KINDS.map((kind) => [IDENTIFIER_COLUMNS[kind], profile.identifiers[kind]])),
        updatedAt: new Date(),
      };
      const [row] = await db()
        .insert(businessProfiles)
        .values(values)
        .onConflictDoUpdate({ target: businessProfiles.businessId, set: values })
        .returning();
      return mapProfile(row);
    },
    async listFacts(businessId) {
      const rows = await db().select().from(profileFacts).where(eq(profileFacts.businessId, businessId)).orderBy(asc(profileFacts.effectiveFrom), asc(profileFacts.createdAt));
      return rows.map(mapFact);
    },
    async saveFact(input) {
      const [row] = await db()
        .insert(profileFacts)
        .values({ businessId: input.businessId, key: input.key, value: input.value, effectiveFrom: input.effectiveFrom, answeredBy: input.answeredBy })
        .onConflictDoUpdate({ target: [profileFacts.businessId, profileFacts.key, profileFacts.effectiveFrom], set: { value: input.value, answeredBy: input.answeredBy, createdAt: sql`CASE WHEN ${profileFacts.value} = ${input.value} THEN ${profileFacts.createdAt} ELSE now() END` } })
        .returning();
      return mapFact(row);
    },
    async syncPeriods(businessId, specs) {
      if (specs.length === 0) return;
      const handle = db();
      // Read together first: on almost every visit each period is already there with these dates, and nothing is written.
      const known = new Map((await findJoined(businessId, undefined)).map((row) => [JSON.stringify([row.obligations.kind, row.obligation_periods.periodKey]), row.obligation_periods]));
      const current = (stored: typeof obligationPeriods.$inferSelect | undefined, spec: PeriodSpec) => stored !== undefined
        && (stored.status !== "not_started" || (stored.dueDate === spec.dueDate && stored.periodStart === spec.periodStart && stored.periodEnd === spec.periodEnd));
      for (const spec of specs) {
        if (current(known.get(JSON.stringify([spec.kind, spec.periodKey])), spec)) continue;
        await handle.insert(obligations).values({ businessId, kind: spec.kind, frequency: spec.frequency }).onConflictDoNothing({ target: [obligations.businessId, obligations.kind] });
        const [obligation] = await handle.select().from(obligations).where(and(eq(obligations.businessId, businessId), eq(obligations.kind, spec.kind)));
        const dates = { periodStart: spec.periodStart, periodEnd: spec.periodEnd, dueDate: spec.dueDate };
        await handle
          .insert(obligationPeriods)
          .values({ businessId, obligationId: obligation.id, periodKey: spec.periodKey, ...dates })
          .onConflictDoNothing({ target: [obligationPeriods.obligationId, obligationPeriods.periodKey] });
        const [existing] = await handle.select().from(obligationPeriods).where(and(eq(obligationPeriods.obligationId, obligation.id), eq(obligationPeriods.periodKey, spec.periodKey)));
        if (!current(existing, spec)) await handle.update(obligationPeriods).set({ ...dates, updatedAt: new Date() }).where(eq(obligationPeriods.id, existing.id));
      }
    },
    async listPeriods(businessId, range) {
      const rows = await findJoined(businessId, and(gte(obligationPeriods.dueDate, range.from), lte(obligationPeriods.dueDate, range.to)));
      return rows
        .map(mapPeriod)
        .sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.kind.localeCompare(right.kind) || left.periodKey.localeCompare(right.periodKey));
    },
    async findPeriod(businessId, kind, periodKey) {
      const rows = await findJoined(businessId, and(eq(obligations.kind, kind), eq(obligationPeriods.periodKey, periodKey)));
      return rows[0] ? mapPeriod(rows[0]) : null;
    },
    async updatePeriod(businessId, periodId, changes) {
      const set: Partial<typeof obligationPeriods.$inferInsert> = { updatedAt: new Date() };
      if (changes.status !== undefined) set.status = changes.status;
      if (changes.approvedAt !== undefined) set.approvedAt = changes.approvedAt ? new Date(changes.approvedAt) : null;
      if (changes.filedOn !== undefined) set.filedOn = changes.filedOn;
      if (changes.filedReference !== undefined) set.filedReference = changes.filedReference;
      if (changes.filedDocumentId !== undefined) set.filedDocumentId = changes.filedDocumentId;
      if (changes.paidOn !== undefined) set.paidOn = changes.paidOn;
      if (changes.paidReference !== undefined) set.paidReference = changes.paidReference;
      if (changes.paidDocumentId !== undefined) set.paidDocumentId = changes.paidDocumentId;
      await db().update(obligationPeriods).set(set).where(and(eq(obligationPeriods.businessId, businessId), eq(obligationPeriods.id, periodId)));
      const rows = await findJoined(businessId, eq(obligationPeriods.id, periodId));
      if (!rows[0]) throw new Error("PERIOD_NOT_FOUND");
      return mapPeriod(rows[0]);
    },
    async recordReminder(businessId, periodId, leadDays, channel) {
      const inserted = await db()
        .insert(remindersSent)
        .values({ businessId, obligationPeriodId: periodId, leadDays, channel })
        .onConflictDoNothing({ target: [remindersSent.obligationPeriodId, remindersSent.leadDays] })
        .returning({ id: remindersSent.id });
      return inserted.length > 0;
    },
    async listReminders(businessId, periodId) {
      const rows = await db().select().from(remindersSent).where(and(eq(remindersSent.businessId, businessId), eq(remindersSent.obligationPeriodId, periodId)));
      return rows.map((row) => ({ leadDays: row.leadDays, channel: row.channel }));
    },
  };
}
