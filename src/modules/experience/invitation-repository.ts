import { and, desc, eq, gt, isNull } from "drizzle-orm";

import type { Database } from "../../db/client";
import { memberInvitations } from "../../db/schema";
import { databaseForOperation } from "../../db/transaction-scope";
import { sharedMemory } from "../shared/shared-memory";
import type { BusinessId, UserId } from "../tenancy/types";

export const INVITATION_ROLES = ["accountant", "viewer"] as const;
export type InvitationRole = (typeof INVITATION_ROLES)[number];

export interface InvitationRecord {
  id: string;
  businessId: BusinessId;
  /** Lower case. */
  email: string;
  role: InvitationRole;
  /** The SHA-256 of the token, in hex. The token itself is never stored. */
  tokenHash: string;
  createdBy: UserId;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  acceptedBy: UserId | null;
  revokedAt: string | null;
}

export interface InvitationRepository {
  create(record: InvitationRecord): Promise<InvitationRecord>;
  findByTokenHash(tokenHash: string): Promise<InvitationRecord | null>;
  listForBusiness(businessId: BusinessId): Promise<InvitationRecord[]>;
  /** Closes the invitation and returns true, only if it is still open (not accepted, not revoked). */
  revoke(businessId: BusinessId, id: string, at: string): Promise<boolean>;
  /** Revokes the open invitations of that address and returns how many. */
  revokeOpenFor(businessId: BusinessId, email: string, at: string): Promise<number>;
  /** Marks it accepted and returns true, only if it is open and not expired at `at`: a token works once. */
  markAccepted(id: string, userId: UserId, at: string): Promise<boolean>;
}

export function createMemoryInvitationRepository(): InvitationRepository {
  const records = new Map<string, InvitationRecord>();
  const isOpen = (record: InvitationRecord) => record.acceptedAt === null && record.revokedAt === null;
  return {
    async create(record) {
      for (const other of records.values()) {
        if (other.tokenHash === record.tokenHash || (other.businessId === record.businessId && other.email === record.email && isOpen(other) && isOpen(record))) throw new Error("INVITATION_CONFLICT");
      }
      records.set(record.id, { ...record });
      return { ...record };
    },
    async findByTokenHash(tokenHash) {
      const found = [...records.values()].find((record) => record.tokenHash === tokenHash);
      return found ? { ...found } : null;
    },
    async listForBusiness(businessId) {
      return [...records.values()].filter((record) => record.businessId === businessId).sort((left, right) => right.createdAt.localeCompare(left.createdAt)).map((record) => ({ ...record }));
    },
    async revoke(businessId, id, at) {
      const record = records.get(id);
      if (!record || record.businessId !== businessId || !isOpen(record)) return false;
      record.revokedAt = at;
      return true;
    },
    async revokeOpenFor(businessId, email, at) {
      let count = 0;
      for (const record of records.values()) {
        if (record.businessId === businessId && record.email === email && isOpen(record)) {
          record.revokedAt = at;
          count += 1;
        }
      }
      return count;
    },
    async markAccepted(id, userId, at) {
      const record = records.get(id);
      if (!record || !isOpen(record) || record.expiresAt <= at) return false;
      record.acceptedAt = at;
      record.acceptedBy = userId;
      return true;
    },
  };
}

type Row = typeof memberInvitations.$inferSelect;
const iso = (value: Date | null) => (value ? value.toISOString() : null);
const toRecord = (row: Row): InvitationRecord => ({
  id: row.id,
  businessId: row.businessId as BusinessId,
  email: row.email,
  role: row.role as InvitationRole,
  tokenHash: row.tokenHash,
  createdBy: row.createdBy as UserId,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  acceptedAt: iso(row.acceptedAt),
  acceptedBy: row.acceptedBy as UserId | null,
  revokedAt: iso(row.revokedAt),
});

/** Statements join the ambient transaction of `database`, so an acceptance and its membership commit together. */
export function createPostgresInvitationRepository(database: Database): InvitationRepository {
  const db = () => databaseForOperation(database);
  const open = and(isNull(memberInvitations.acceptedAt), isNull(memberInvitations.revokedAt));
  return {
    async create(record) {
      const [row] = await db().insert(memberInvitations).values({
        id: record.id,
        businessId: record.businessId,
        email: record.email,
        role: record.role,
        tokenHash: record.tokenHash,
        createdBy: record.createdBy,
        createdAt: new Date(record.createdAt),
        expiresAt: new Date(record.expiresAt),
      }).returning();
      return toRecord(row);
    },
    async findByTokenHash(tokenHash) {
      const [row] = await db().select().from(memberInvitations).where(eq(memberInvitations.tokenHash, tokenHash)).limit(1);
      return row ? toRecord(row) : null;
    },
    async listForBusiness(businessId) {
      return (await db().select().from(memberInvitations).where(eq(memberInvitations.businessId, businessId)).orderBy(desc(memberInvitations.createdAt))).map(toRecord);
    },
    async revoke(businessId, id, at) {
      const rows = await db().update(memberInvitations).set({ revokedAt: new Date(at) }).where(and(eq(memberInvitations.businessId, businessId), eq(memberInvitations.id, id), open)).returning({ id: memberInvitations.id });
      return rows.length === 1;
    },
    async revokeOpenFor(businessId, email, at) {
      const rows = await db().update(memberInvitations).set({ revokedAt: new Date(at) }).where(and(eq(memberInvitations.businessId, businessId), eq(memberInvitations.email, email), open)).returning({ id: memberInvitations.id });
      return rows.length;
    },
    async markAccepted(id, userId, at) {
      const rows = await db().update(memberInvitations).set({ acceptedAt: new Date(at), acceptedBy: userId }).where(and(eq(memberInvitations.id, id), open, gt(memberInvitations.expiresAt, new Date(at)))).returning({ id: memberInvitations.id });
      return rows.length === 1;
    },
  };
}

/** The repository of a persistence context: the database one in PostgreSQL mode, one shared memory one otherwise. */
export function invitationRepositoryFor(persistence: { database?: Database }): InvitationRepository {
  return persistence.database ? createPostgresInvitationRepository(persistence.database) : sharedMemory("invitations", createMemoryInvitationRepository);
}
