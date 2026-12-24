import { isApplicationError } from "../accounting/application-error";
import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, sql } from "drizzle-orm";

import type { Database } from "../../db/client";
import { databaseForOperation, transactionWithDatabase } from "../../db/transaction-scope";
import { defaultCategorySeeds } from "../../db/seed/default-categories";
import {
  auditEvents,
  businesses,
  categories,
  joinRequests,
  memberships,
  users,
} from "../../db/schema";
import type { AuthIdentity } from "../auth/auth-provider";
import {
  ONBOARDING_ERROR_CODES,
  OnboardingError,
  assertPendingBusinessCreationInput,
  type Business,
  type BusinessCreateInput,
  type BusinessLifecycleUpdate,
  validateBusinessStatusTransition,
  type BusinessSearchResult,
  type JoinRequest,
  type OnboardingRepository,
} from "./business-service";
import type { BusinessId, Membership, MembershipStatus, UserId } from "./types";

function id<T extends string>(value: string): T {
  return value as T;
}

function normalizedEmail(email: string): string {
  return email.trim().toLocaleLowerCase("en-US");
}

/**
 * An error the services throw on purpose, to be rethrown as it is: the named ones of the original modules, and any other
 * module error (`LedgerError`, `MoneyError`, `BankError` and so on) by the shared shape check.
 */
function isDomainError(error: unknown): error is Error & { code: string } {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return typeof candidate.code === "string" && (isApplicationError(error) || [
    "OnboardingError",
    "MembershipAdministrationError",
    "BusinessLifecycleError",
    "CategoryError",
    "CurrencyError",
    "InvoiceError",
    "PlatformError",
    "ProjectError",
  ].includes(candidate.name as string));
}

function driverCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as { code?: unknown; cause?: unknown };
  if (typeof candidate.code === "string") return candidate.code;
  return candidate.cause ? driverCode(candidate.cause) : null;
}

function constraintName(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const candidate = error as { constraint?: unknown; detail?: unknown; cause?: unknown };
  if (typeof candidate.constraint === "string") return candidate.constraint;
  if (typeof candidate.detail === "string") return candidate.detail;
  return candidate.cause ? constraintName(candidate.cause) : "";
}

function mapDriverError(error: unknown): OnboardingError | null {
  const code = driverCode(error);
  if (!code) return null;
  const constraint = constraintName(error);
  if (code === "23505" && constraint.includes("memberships_user_business_unique")) {
    return new OnboardingError(ONBOARDING_ERROR_CODES.DUPLICATE_MEMBERSHIP);
  }
  if (code === "23505" && constraint.includes("join_requests_one_pending_per_requester_business")) {
    return new OnboardingError(ONBOARDING_ERROR_CODES.PENDING_REQUEST_CONFLICT);
  }
  if (code === "23523" || code === "23503" || code === "23505" || code === "23514") {
    return new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
  }
  return new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
}

function preserveOrMap(error: unknown): never {
  if (isDomainError(error)) throw error;
  const mapped = mapDriverError(error);
  if (mapped) throw mapped;
  throw error;
}

function mapMembership(row: typeof memberships.$inferSelect): Membership {
  return {
    membershipId: row.id,
    userId: id<UserId>(row.userId),
    businessId: id<BusinessId>(row.businessId),
    role: row.role,
    isActive: row.isActive,
    status: row.status as MembershipStatus,
  };
}

function mapJoinRequest(row: typeof joinRequests.$inferSelect): JoinRequest {
  return {
    id: row.id,
    businessId: id<BusinessId>(row.businessId),
    requesterId: id<UserId>(row.requesterId),
    requestedRole: "administrator",
    status: row.status,
    reviewerId: row.reviewedBy ? id<UserId>(row.reviewedBy) : null,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapBusiness(row: typeof businesses.$inferSelect, createdBy: UserId): Business {
  if (row.baseCurrencyKind !== "standard" || row.baseCurrencyCode !== "GBP" || row.baseCurrencyId !== null) {
    throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
  }
  return {
    id: id<BusinessId>(row.id),
    name: row.name,
    normalizedName: row.normalizedSearchName,
    status: row.status as Business["status"],
    isActive: row.status === "active" && row.isActive,
    activatedAt: row.activatedAt?.toISOString() ?? null,
    serviceExpiresAt: row.serviceExpiresAt?.toISOString() ?? null,
    suspendedAt: row.suspendedAt?.toISOString() ?? null,
    suspensionReason: row.suspensionReason,
    baseCurrencyKind: "standard",
    baseCurrencyCode: "GBP",
    baseCurrencyId: null,
    createdBy,
  };
}

/** Each audit action, by family, and the entity it is about. Exact actions come before prefixes. */
const AUDIT_ENTITY_TYPES: readonly (readonly [action: string, entityType: string])[] = [
  ["ownership_transferred", "membership"],
  ["project_", "project"],
  ["document_uploaded", "document"],
  ["document_removed", "document"],
  ["statement_imported", "statement_import"],
  // LH-080: a statement PDF was read; the entity is the reading, and only its line count is noted.
  ["statement_read", "statement_reading"],
  ["statement_reading_", "statement_reading"],
  ["statement_movement_", "movement"],
  // LH-081: the owner took or changed the AI's proposal for a statement line; the entity is the line.
  ["review_proposal_", "movement"],
  ["business_", "business"],
  ["join_request_", "join_request"],
  ["membership_", "membership"],
  ["category_", "category"],
  ["invoice_", "invoice"],
  ["account_heading_", "account_heading"],
  ["account_template_", "account_template"],
  ["standard_headings_created", "business"],
  ["financial_year_", "financial_year"],
  ["money_account_", "money_account"],
  ["movement_", "movement"],
  ["transfer_", "transfer"],
  ["workbook_", "workbook_export"],
  ["annex_", "annex"],
  ["domain_event_", "domain_event"],
  ["report_", "report"],
  ["payroll_", "payroll"],
  ["period_", "period"],
  ["ledger_", "ledger"],
  ["identifier_", "identifier"],
  ["cash_counted", "money_account"],
  ["account_confirmed_unused", "money_account"],
  ["loan_", "loan"],
  ["coding_rule_", "coding_rule"],
  ["statement_balances_set", "statement_period"],
  ["statement_period_", "statement_period"],
  ["statement_evidence_", "statement_period"],
  ["gst_correction_", "gst_correction"],
  ["profile_changed", "profile"],
  ["obligation_", "obligation"],
  ["contact_", "contact"],
  ["archive_", "archive"],
  ["member_invited", "invitation"],
  ["member_invitation_", "invitation"],
  ["distribution_", "distribution"],
  ["handoff_", "handoff"],
  ["filing_input_", "filing_input"],
  ["filing_", "filing_pack"],
];

/** The stored entity type of an audit action, or null when it has no mapping (it then falls back to the action). */
export function auditEntityType(type: string): string | null {
  const match = AUDIT_ENTITY_TYPES.find(([action]) => action.endsWith("_") ? type.startsWith(action) : type === action);
  return match ? match[1] : null;
}

function entityType(type: string): string {
  return auditEntityType(type) ?? type;
}

function createRepository(db: Database, transactionCount: { value: number }): OnboardingRepository {
  const repository: OnboardingRepository = {
    get transactionCount() {
      return transactionCount.value;
    },

    async transaction<T>(operation: (repository: OnboardingRepository) => Promise<T>): Promise<T> {
      transactionCount.value += 1;
      try {
        return await transactionWithDatabase(db, () => operation(createRepository(databaseForOperation(db), transactionCount)));
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async upsertUser(identity: AuthIdentity): Promise<UserId> {
      const normalized = normalizedEmail(identity.email);
      const values = {
        email: identity.email.trim(),
        normalizedEmail: normalized,
        displayName: identity.displayName.trim(),
        verificationState: identity.emailVerified ? "verified" as const : "unverified" as const,
        updatedAt: new Date(),
      };
      const canRelinkByVerifiedFirebaseEmail = identity.provider === "firebase" && identity.emailVerified;

      try {
        const [providerUser] = await db.select({ id: users.id, email: users.email, normalizedEmail: users.normalizedEmail, displayName: users.displayName, verificationState: users.verificationState }).from(users)
          .where(eq(users.providerId, identity.providerUserId)).limit(1);
        // Every request comes through here: a person whose details are the ones already kept costs no write.
        if (providerUser && providerUser.email === values.email && providerUser.normalizedEmail === values.normalizedEmail
          && providerUser.displayName === values.displayName && providerUser.verificationState === values.verificationState) return id<UserId>(providerUser.id);
        if (providerUser) {
          const [row] = await db.update(users).set(values).where(eq(users.id, providerUser.id)).returning({ id: users.id });
          if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
          return id<UserId>(row.id);
        }

        if (canRelinkByVerifiedFirebaseEmail) {
          const [emailUser] = await db.select({ id: users.id, verificationState: users.verificationState }).from(users)
            .where(eq(users.normalizedEmail, normalized)).limit(1);
          if (emailUser) {
            // The row was made by somebody who never confirmed the address: it goes to the person who has, and only to them.
            if (emailUser.verificationState !== "verified") await db.update(users).set({ ...values, providerId: identity.providerUserId }).where(eq(users.id, emailUser.id));
            return id<UserId>(emailUser.id);
          }
        }

        const [created] = await db.insert(users).values({ id: randomUUID(), providerId: identity.providerUserId, ...values })
          .onConflictDoNothing().returning({ id: users.id });
        if (created) return id<UserId>(created.id);

        const [concurrentProviderUser] = await db.select({ id: users.id }).from(users)
          .where(eq(users.providerId, identity.providerUserId)).limit(1);
        if (concurrentProviderUser) {
          const [row] = await db.update(users).set(values).where(eq(users.id, concurrentProviderUser.id)).returning({ id: users.id });
          if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
          return id<UserId>(row.id);
        }

        if (canRelinkByVerifiedFirebaseEmail) {
          const [concurrentEmailUser] = await db.select({ id: users.id }).from(users)
            .where(eq(users.normalizedEmail, normalized)).limit(1);
          if (concurrentEmailUser) {
            return id<UserId>(concurrentEmailUser.id);
          }
        }

        throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findMembership(userId, businessId) {
      try {
        const [row] = await db.select().from(memberships).where(and(
          eq(memberships.userId, userId),
          eq(memberships.businessId, businessId),
        )).limit(1);
        return row ? mapMembership(row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async lockMembership(userId, businessId) {
      try {
        await db.execute(sql`SELECT id FROM memberships WHERE user_id = ${userId} AND business_id = ${businessId} FOR UPDATE`);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async lockBusiness(businessId) {
      try {
        await db.execute(sql`SELECT id FROM businesses WHERE id = ${businessId} FOR UPDATE`);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findUserById(userId) {
      try {
        const [row] = await db.select({ email: users.email, displayName: users.displayName }).from(users).where(eq(users.id, userId)).limit(1);
        return row ?? null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findBusinessStatus(businessId) {
      const business = await repository.findBusiness(businessId);
      if (!business) return null;
      return business.status === "active" && business.isActive ? "active" : business.status === "active" ? "suspended" : business.status;
    },

    async createBusiness(input: BusinessCreateInput) {
      try {
        assertPendingBusinessCreationInput(input);
        return await db.transaction(async (transaction) => {
          // Serialize requests by applicant, including when no matching business exists yet.
          await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`business_requests:${input.createdBy}`}, 0))`);
          const [duplicate] = await transaction.select({ id: businesses.id }).from(businesses).where(and(
            eq(businesses.createdBy, input.createdBy),
            eq(businesses.normalizedSearchName, input.normalizedName),
          )).limit(1);
          if (duplicate) throw new OnboardingError(ONBOARDING_ERROR_CODES.BUSINESS_REQUEST_DUPLICATE);

          const [row] = await transaction.insert(businesses).values({
            name: input.name,
            normalizedSearchName: input.normalizedName,
            baseCurrencyKind: input.baseCurrencyKind,
            baseCurrencyCode: input.baseCurrencyCode,
            baseCurrencyId: input.baseCurrencyId,
            createdBy: input.createdBy,
            status: "pending",
            isActive: false,
            activatedAt: null,
            serviceExpiresAt: null,
            suspendedAt: null,
            suspensionReason: null,
          }).returning();
          if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
          return mapBusiness(row, input.createdBy);
        });
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async provisionDefaultCategories(businessId) {
      try {
        await db.insert(categories).values(defaultCategorySeeds.map((seed) => ({
          businessId,
          name: seed.name,
          isActive: true,
        })));
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async createMembership(membership) {
      try {
        const [row] = await db.insert(memberships).values({
          id: membership.membershipId,
          userId: membership.userId,
          businessId: membership.businessId,
        role: membership.role,
        isActive: membership.isActive,
        status: membership.status,
        }).returning();
        if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        return mapMembership(row);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

      async updateMembership(membership, expected) {
      try {
        const [row] = await db.update(memberships).set({
          role: membership.role,
          isActive: membership.isActive,
          status: membership.status,
          updatedAt: new Date(),
        }).where(and(
          eq(memberships.id, membership.membershipId),
          ...(expected ? [eq(memberships.isActive, expected.isActive), eq(memberships.role, expected.role), ...(expected.status ? [eq(memberships.status, expected.status)] : [])] : []),
        )).returning();
        if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        return mapMembership(row);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async deleteMembership(membershipId, expected) {
      try {
        const rows = await db.delete(memberships).where(and(
          eq(memberships.id, membershipId),
          ...(expected ? [eq(memberships.isActive, expected.isActive), eq(memberships.role, expected.role), ...(expected.status ? [eq(memberships.status, expected.status)] : [])] : []),
        )).returning({ id: memberships.id });
        if (rows.length === 0) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async listMemberships(businessId) {
      try {
        const rows = await db.select().from(memberships).where(eq(memberships.businessId, businessId));
        return rows.map(mapMembership);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async listBusinessesForUser(userId) {
      try {
        const rows = await db.select({ business: businesses, membership: memberships }).from(memberships)
          .innerJoin(businesses, eq(memberships.businessId, businesses.id))
          .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), eq(memberships.isActive, true)));
        const result: Array<{ business: Business; membership: Membership }> = [];
        for (const row of rows) {
          const creator = row.business.createdBy ?? (await db.select({ actorId: auditEvents.actorId }).from(auditEvents).where(and(
            eq(auditEvents.businessId, row.business.id),
             eq(auditEvents.action, "business_requested"),
            eq(auditEvents.entityId, row.business.id),
          )).limit(1))[0]?.actorId;
          if (!creator) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
          result.push({ business: mapBusiness(row.business, id<UserId>(creator)), membership: mapMembership(row.membership) });
        }
        return result;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async appendAuditEvent(input) {
      try {
        const [row] = await db.insert(auditEvents).values({
          businessId: input.businessId,
          actorType: "user",
          actorId: input.actorId,
          action: input.type,
          entityType: entityType(input.type),
          entityId: input.entityId,
          metadata: input.metadata ?? {},
        }).returning();
        if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        return {
          id: row.id,
          businessId: id<BusinessId>(row.businessId),
          actorId: id<UserId>(row.actorId ?? ""),
          type: row.action,
          entityId: row.entityId,
          createdAt: row.createdAt.toISOString(),
        };
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async listAuditEvents(businessId) {
      try {
        const rows = await db.select().from(auditEvents).where(eq(auditEvents.businessId, businessId)).orderBy(asc(auditEvents.createdAt));
        return rows.map((row) => ({ id: row.id, businessId: id<BusinessId>(row.businessId), actorId: id<UserId>(row.actorId ?? ""), type: row.action, entityId: row.entityId, metadata: (row.metadata ?? {}) as Record<string, unknown>, createdAt: row.createdAt.toISOString() }));
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findBusiness(businessId) {
      try {
        const [row] = await db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1);
        if (!row) return null;
        const creator = row.createdBy ?? (await db.select({ actorId: auditEvents.actorId }).from(auditEvents).where(and(
          eq(auditEvents.businessId, businessId),
           eq(auditEvents.action, "business_requested"),
          eq(auditEvents.entityId, businessId),
        )).limit(1))[0]?.actorId;
        if (!creator) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        return mapBusiness(row, id<UserId>(creator));
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async updateBusinessStatus(businessId, isActive) {
      return repository.updateBusinessLifecycle(businessId, {
        status: isActive ? "active" : "suspended",
        suspendedAt: isActive ? null : new Date().toISOString(),
        suspensionReason: isActive ? null : "Business deactivated",
      });
    },

    async updateBusinessLifecycle(businessId, input: BusinessLifecycleUpdate, expectedStatus) {
      try {
        const current = await repository.findBusiness(businessId);
        if (!current) throw new OnboardingError(ONBOARDING_ERROR_CODES.MISSING_BUSINESS);
        validateBusinessStatusTransition(current.status, input.status);
        if (input.status === "active") {
          const [owner] = await db.select({ id: memberships.id }).from(memberships).where(and(
            eq(memberships.businessId, businessId),
            eq(memberships.role, "owner_admin"),
            eq(memberships.status, "active"),
            eq(memberships.isActive, true),
          )).limit(1);
          if (!owner) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        }
        const [row] = await db.update(businesses).set({
          status: input.status,
          isActive: input.status === "active",
          activatedAt: input.activatedAt === undefined ? undefined : input.activatedAt ? new Date(input.activatedAt) : null,
          serviceExpiresAt: input.serviceExpiresAt === undefined ? undefined : input.serviceExpiresAt ? new Date(input.serviceExpiresAt) : null,
          suspendedAt: input.suspendedAt === undefined ? undefined : input.suspendedAt ? new Date(input.suspendedAt) : null,
          suspensionReason: input.suspensionReason,
          updatedAt: new Date(),
        }).where(and(
          eq(businesses.id, businessId),
          ...(expectedStatus ? [eq(businesses.status, expectedStatus)] : []),
        )).returning();
        if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.MISSING_BUSINESS);
        if (!row.createdBy) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        return mapBusiness(row, id<UserId>(row.createdBy));
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async listBusinesses() {
      try {
        const rows = await db.select().from(businesses).orderBy(asc(businesses.createdAt), asc(businesses.id));
        return rows.flatMap((row) => row.createdBy ? [mapBusiness(row, id<UserId>(row.createdBy))] : []);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async searchBusinesses(normalizedQuery): Promise<BusinessSearchResult[]> {
      try {
        const rows = await db.select({ id: businesses.id, name: businesses.name, status: businesses.status }).from(businesses).where(and(
          eq(businesses.status, "active"),
          // Not LIKE: a % or a _ typed in the search would match every name.
          sql`strpos(${businesses.normalizedSearchName}, ${normalizedQuery}) > 0`,
        )).orderBy(asc(businesses.name));
        return rows.map((row) => ({ id: id<BusinessId>(row.id), name: row.name, isActive: true as const }));
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async listCategories(businessId) {
      try {
        const rows = await db.select().from(categories).where(eq(categories.businessId, businessId));
        return rows.map((row) => ({ id: row.id, businessId: id<BusinessId>(row.businessId), name: row.name, isActive: row.isActive }));
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findCategory(businessId, categoryId) {
      const rows = await repository.listCategories(businessId);
      return rows.find((category) => category.id === categoryId) ?? null;
    },

    async findCategoryByName(businessId, normalizedName, ignoredId) {
      const rows = await repository.listCategories(businessId);
      return rows.find((category) => category.id !== ignoredId && category.name.trim().toLocaleLowerCase("en-US") === normalizedName) ?? null;
    },

    async createCategory(category) {
      try {
        const [row] = await db.insert(categories).values({ id: category.id, businessId: category.businessId, name: category.name, isActive: category.isActive }).returning();
        if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        return { id: row.id, businessId: id<BusinessId>(row.businessId), name: row.name, isActive: row.isActive };
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async updateCategory(category) {
      try {
        const [row] = await db.update(categories).set({ name: category.name, isActive: category.isActive, updatedAt: new Date() }).where(and(eq(categories.id, category.id), eq(categories.businessId, category.businessId))).returning();
        if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        return { id: row.id, businessId: id<BusinessId>(row.businessId), name: row.name, isActive: row.isActive };
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async createJoinRequest(input) {
      try {
        const [row] = await db.insert(joinRequests).values({ requesterId: input.requesterId, businessId: input.businessId, requestedRole: input.requestedRole, status: input.status }).returning();
        if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        return mapJoinRequest(row);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async findJoinRequest(joinRequestId) {
      try {
        const [row] = await db.select().from(joinRequests).where(eq(joinRequests.id, joinRequestId)).limit(1);
        return row ? mapJoinRequest(row) : null;
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async listJoinRequests(businessId) {
      try {
        const rows = await db.select().from(joinRequests).where(and(eq(joinRequests.businessId, businessId), eq(joinRequests.status, "pending"))).orderBy(desc(joinRequests.createdAt), desc(joinRequests.id));
        return rows.map(mapJoinRequest);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async listUserJoinRequests(businessId, requesterId) {
      try {
        const rows = await db.select().from(joinRequests).where(and(eq(joinRequests.businessId, businessId), eq(joinRequests.requesterId, requesterId))).orderBy(asc(joinRequests.createdAt), asc(joinRequests.id));
        return rows.map(mapJoinRequest);
      } catch (error) {
        return preserveOrMap(error);
      }
    },

    async updateJoinRequest(input) {
      try {
        const [row] = await db.update(joinRequests).set({ status: input.status, reviewedBy: input.reviewerId, reviewedAt: input.reviewedAt ? new Date(input.reviewedAt) : null, updatedAt: new Date() }).where(and(
          eq(joinRequests.id, input.id),
          eq(joinRequests.businessId, input.businessId),
          eq(joinRequests.status, "pending"),
        )).returning();
        if (!row) throw new OnboardingError(ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT);
        return mapJoinRequest(row);
      } catch (error) {
        return preserveOrMap(error);
      }
    },
  };

  return repository;
}

export function createPostgresOnboardingRepository(db: Database): OnboardingRepository {
  return createRepository(db, { value: 0 });
}
