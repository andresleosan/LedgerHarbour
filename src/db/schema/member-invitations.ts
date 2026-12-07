import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { check, foreignKey, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import { businessesReference } from "./businesses";
import { memberships } from "./memberships";
import { users } from "./users";

/** An invitation to join a business as accountant or viewer. Only the SHA-256 of the random token is stored. */
export const memberInvitations = pgTable(
  "member_invitations",
  {
    id: text("id").primaryKey().$defaultFn(() => randomUUID()),
    businessId: text("business_id").notNull().references(() => businessesReference.id),
    email: text("email").notNull(),
    role: text("role").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: text("accepted_by").references(() => users.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("member_invitations_business_id_unique").on(table.businessId, table.id),
    uniqueIndex("member_invitations_token_hash_unique").on(table.tokenHash),
    uniqueIndex("member_invitations_open_unique").on(table.businessId, table.email).where(sql`accepted_at IS NULL AND revoked_at IS NULL`),
    index("member_invitations_business_created_idx").on(table.businessId, table.createdAt),
    foreignKey({ columns: [table.createdBy, table.businessId], foreignColumns: [memberships.userId, memberships.businessId], name: "member_invitations_creator_fk" }),
    check("member_invitations_email_check", sql`${table.email} = lower(${table.email}) AND char_length(${table.email}) BETWEEN 3 AND 320`),
    check("member_invitations_role_check", sql`${table.role} IN ('accountant', 'viewer')`),
    check("member_invitations_token_hash_check", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check("member_invitations_expiry_check", sql`${table.expiresAt} > ${table.createdAt}`),
    check("member_invitations_accepted_pair_check", sql`(${table.acceptedAt} IS NULL) = (${table.acceptedBy} IS NULL)`),
    check("member_invitations_closed_check", sql`${table.acceptedAt} IS NULL OR ${table.revokedAt} IS NULL`),
  ],
);

export type MemberInvitationRow = typeof memberInvitations.$inferSelect;
