import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";

import type { Database } from "../../db/client";
import { readTogether } from "../../db/read-once";
import { databaseForOperation } from "../../db/transaction-scope";
import { contacts, invoiceLines } from "../../db/schema";
import { formatPence, parsePounds } from "../accounting/money";
import type { GstTreatment } from "../gst/contract";
import type { BusinessId } from "../tenancy/types";

export const CONTACT_KINDS = ["supplier", "customer", "both"] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

/** A supplier or customer. A merged contact keeps its row and points at the survivor. */
export interface Contact {
  id: string;
  businessId: BusinessId;
  name: string;
  /** Trimmed, lower case, single spaces: what two spellings are compared by. */
  normalizedName: string;
  kind: ContactKind;
  email: string | null;
  /** The counterparty's own GST number, printed on its documents. */
  gstNumber: string | null;
  defaultHeadingId: string | null;
  defaultGstTreatment: GstTreatment | null;
  defaultMoneyAccountId: string | null;
  mergedIntoId: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One line read from a purchase document (AUT-1). Amounts are whole pence. */
export interface PurchaseLine {
  lineNo: number;
  description: string;
  quantity: number;
  netPence: number;
  gstPence: number;
  gstTreatment: GstTreatment | null;
  headingId: string | null;
  /** 0 to 1; null when the line was typed by the owner. */
  confidence: number | null;
}

export function normalizeContactName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export interface PurchasesRepository {
  findContactById(businessId: BusinessId, contactId: string): Promise<Contact | null>;
  /** Looks through merged contacts too: the old spelling must find the survivor, not create a new contact. */
  findContactByName(businessId: BusinessId, name: string): Promise<Contact | null>;
  createContact(contact: Contact): Promise<Contact>;
  updateContact(contact: Contact): Promise<Contact>;
  /** Every contact including merged ones, by name. */
  listContacts(businessId: BusinessId): Promise<Contact[]>;
  /** Points `fromId` (and anything already merged into it) at `intoId`. */
  mergeContacts(businessId: BusinessId, fromId: string, intoId: string, now: string): Promise<Contact>;
  /** Replaces every line of the invoice; [] clears them. */
  replaceInvoiceLines(businessId: BusinessId, invoiceId: string, lines: readonly PurchaseLine[], now: string): Promise<PurchaseLine[]>;
  listInvoiceLines(businessId: BusinessId, invoiceId: string): Promise<PurchaseLine[]>;
}

export class PurchasesError extends Error {
  readonly name = "PurchasesError";
  constructor(readonly code: "CONTACT_NOT_FOUND" | "CONTACT_NAME_TAKEN" | "INVALID_MERGE" | "INVALID_LINES" | "NO_ALLOCATION" | "INVALID_CONTACT" | "BUSINESS_ACCESS_DENIED" | "INSUFFICIENT_CAPABILITY" | "INACTIVE_BUSINESS" | "INVOICE_NOT_FOUND") {
    super(code);
  }
}

/** Resolves a contact to the one it was merged into, following the chain. */
export async function survivingContact(repository: PurchasesRepository, businessId: BusinessId, contactId: string): Promise<Contact | null> {
  let contact = await repository.findContactById(businessId, contactId);
  for (let hops = 0; contact?.mergedIntoId && hops < 50; hops += 1) {
    contact = await repository.findContactById(businessId, contact.mergedIntoId);
  }
  return contact;
}

class MemoryPurchasesRepository implements PurchasesRepository {
  private readonly contacts = new Map<string, Contact>();
  private readonly lines = new Map<string, { businessId: BusinessId; lines: PurchaseLine[] }>();

  async findContactById(businessId: BusinessId, contactId: string) {
    const contact = this.contacts.get(contactId);
    return contact?.businessId === businessId ? { ...contact } : null;
  }

  async findContactByName(businessId: BusinessId, name: string) {
    const key = normalizeContactName(name);
    const matches = [...this.contacts.values()].filter((contact) => contact.businessId === businessId && contact.normalizedName === key);
    // A live contact wins over a merged row that carries the same spelling.
    const found = matches.find((contact) => contact.mergedIntoId === null) ?? matches[0];
    return found ? { ...found } : null;
  }

  async createContact(contact: Contact) {
    const taken = [...this.contacts.values()].some((candidate) => candidate.businessId === contact.businessId && candidate.mergedIntoId === null && candidate.normalizedName === contact.normalizedName);
    if (taken || this.contacts.has(contact.id)) throw new PurchasesError("CONTACT_NAME_TAKEN");
    this.contacts.set(contact.id, { ...contact });
    return { ...contact };
  }

  async updateContact(contact: Contact) {
    const current = this.contacts.get(contact.id);
    if (!current || current.businessId !== contact.businessId) throw new PurchasesError("CONTACT_NOT_FOUND");
    const taken = contact.mergedIntoId === null && [...this.contacts.values()].some((candidate) => candidate.id !== contact.id && candidate.businessId === contact.businessId && candidate.mergedIntoId === null && candidate.normalizedName === contact.normalizedName);
    if (taken) throw new PurchasesError("CONTACT_NAME_TAKEN");
    this.contacts.set(contact.id, { ...contact });
    return { ...contact };
  }

  async listContacts(businessId: BusinessId) {
    return [...this.contacts.values()].filter((contact) => contact.businessId === businessId)
      .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id)).map((contact) => ({ ...contact }));
  }

  async mergeContacts(businessId: BusinessId, fromId: string, intoId: string, now: string) {
    const from = this.contacts.get(fromId);
    const into = this.contacts.get(intoId);
    if (!from || !into || from.businessId !== businessId || into.businessId !== businessId) throw new PurchasesError("CONTACT_NOT_FOUND");
    if (fromId === intoId || from.mergedIntoId || into.mergedIntoId) throw new PurchasesError("INVALID_MERGE");
    for (const contact of this.contacts.values()) {
      if (contact.businessId === businessId && contact.mergedIntoId === fromId) this.contacts.set(contact.id, { ...contact, mergedIntoId: intoId, updatedAt: now });
    }
    const merged = { ...from, mergedIntoId: intoId, updatedAt: now };
    this.contacts.set(fromId, merged);
    // The survivor learns what the merged spelling knew and it did not.
    this.contacts.set(intoId, {
      ...into,
      gstNumber: into.gstNumber ?? from.gstNumber,
      email: into.email ?? from.email,
      defaultHeadingId: into.defaultHeadingId ?? from.defaultHeadingId,
      defaultGstTreatment: into.defaultGstTreatment ?? from.defaultGstTreatment,
      defaultMoneyAccountId: into.defaultMoneyAccountId ?? from.defaultMoneyAccountId,
      updatedAt: now,
    });
    return { ...merged };
  }

  async replaceInvoiceLines(businessId: BusinessId, invoiceId: string, lines: readonly PurchaseLine[]) {
    const stored = this.lines.get(invoiceId);
    if (stored && stored.businessId !== businessId) throw new PurchasesError("INVALID_LINES");
    if (lines.length === 0) this.lines.delete(invoiceId);
    else this.lines.set(invoiceId, { businessId, lines: lines.map((line) => ({ ...line })) });
    return lines.map((line) => ({ ...line }));
  }

  async listInvoiceLines(businessId: BusinessId, invoiceId: string) {
    const stored = this.lines.get(invoiceId);
    return stored?.businessId === businessId ? stored.lines.map((line) => ({ ...line })) : [];
  }
}

export function createMemoryPurchasesRepository(): PurchasesRepository {
  return new MemoryPurchasesRepository();
}

function contactFromRow(row: typeof contacts.$inferSelect): Contact {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    name: row.name,
    normalizedName: row.normalizedName,
    kind: row.kind as ContactKind,
    email: row.email,
    gstNumber: row.gstNumber,
    defaultHeadingId: row.defaultHeadingId,
    defaultGstTreatment: row.defaultGstTreatment as GstTreatment | null,
    defaultMoneyAccountId: row.defaultMoneyAccountId,
    mergedIntoId: row.mergedIntoId,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function contactValues(contact: Contact) {
  return {
    name: contact.name,
    normalizedName: contact.normalizedName,
    kind: contact.kind,
    email: contact.email,
    gstNumber: contact.gstNumber,
    defaultHeadingId: contact.defaultHeadingId,
    defaultGstTreatment: contact.defaultGstTreatment,
    defaultMoneyAccountId: contact.defaultMoneyAccountId,
    mergedIntoId: contact.mergedIntoId,
    isActive: contact.isActive,
    updatedAt: new Date(contact.updatedAt),
  };
}

function lineFromRow(row: typeof invoiceLines.$inferSelect): PurchaseLine {
  return {
    lineNo: row.lineNo,
    description: row.description,
    quantity: Number(row.quantity),
    netPence: parsePounds(row.netAmount),
    gstPence: parsePounds(row.gstAmount),
    gstTreatment: row.gstTreatment as GstTreatment | null,
    headingId: row.headingId,
    confidence: row.confidence === null ? null : Number(row.confidence),
  };
}

/** A database refusal (a foreign key, a duplicate name) becomes a typed purchases error. */
function mapDatabaseError(error: unknown): never {
  if (error instanceof PurchasesError) throw error;
  let cause: unknown = error;
  for (let depth = 0; depth < 5 && cause && typeof cause === "object"; depth += 1) {
    const code = (cause as { code?: unknown }).code;
    if (code === "23505") throw new PurchasesError("CONTACT_NAME_TAKEN");
    if (code === "23503") throw new PurchasesError("INVALID_LINES");
    cause = (cause as { cause?: unknown }).cause;
  }
  throw error;
}

export function createPostgresPurchasesRepository(database: Database): PurchasesRepository {
  return {
    async findContactById(businessId, contactId) {
      const db = databaseForOperation(database);
      const all = await readTogether(database, `contacts:${businessId}`, async () => new Map((await this.listContacts(businessId)).map((contact) => [contact.id, contact])));
      if (all) { const contact = all.get(contactId); return contact ? { ...contact } : null; }
      const [row] = await db.select().from(contacts).where(and(eq(contacts.businessId, businessId), eq(contacts.id, contactId))).limit(1);
      return row ? contactFromRow(row) : null;
    },

    async findContactByName(businessId, name) {
      const db = databaseForOperation(database);
      const rows = await db.select().from(contacts).where(and(eq(contacts.businessId, businessId), eq(contacts.normalizedName, normalizeContactName(name))));
      const found = rows.find((row) => row.mergedIntoId === null) ?? rows[0];
      return found ? contactFromRow(found) : null;
    },

    async createContact(contact) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.insert(contacts).values({ id: contact.id, businessId: contact.businessId, createdAt: new Date(contact.createdAt), ...contactValues(contact) }).returning();
        return contactFromRow(row);
      } catch (error) {
        return mapDatabaseError(error);
      }
    },

    async updateContact(contact) {
      const db = databaseForOperation(database);
      try {
        const [row] = await db.update(contacts).set(contactValues(contact)).where(and(eq(contacts.businessId, contact.businessId), eq(contacts.id, contact.id))).returning();
        if (!row) throw new PurchasesError("CONTACT_NOT_FOUND");
        return contactFromRow(row);
      } catch (error) {
        return mapDatabaseError(error);
      }
    },

    async listContacts(businessId) {
      const db = databaseForOperation(database);
      const rows = await db.select().from(contacts).where(eq(contacts.businessId, businessId)).orderBy(asc(contacts.name), asc(contacts.id));
      return rows.map(contactFromRow);
    },

    async mergeContacts(businessId, fromId, intoId, now) {
      const db = databaseForOperation(database);
      const [from] = await db.select().from(contacts).where(and(eq(contacts.businessId, businessId), eq(contacts.id, fromId))).limit(1);
      const [into] = await db.select().from(contacts).where(and(eq(contacts.businessId, businessId), eq(contacts.id, intoId))).limit(1);
      if (!from || !into) throw new PurchasesError("CONTACT_NOT_FOUND");
      if (fromId === intoId || from.mergedIntoId || into.mergedIntoId) throw new PurchasesError("INVALID_MERGE");
      const at = new Date(now);
      await db.update(contacts).set({ mergedIntoId: intoId, updatedAt: at }).where(and(eq(contacts.businessId, businessId), eq(contacts.mergedIntoId, fromId)));
      const [merged] = await db.update(contacts).set({ mergedIntoId: intoId, updatedAt: at }).where(and(eq(contacts.businessId, businessId), eq(contacts.id, fromId))).returning();
      await db.update(contacts).set({
        gstNumber: into.gstNumber ?? from.gstNumber,
        email: into.email ?? from.email,
        defaultHeadingId: into.defaultHeadingId ?? from.defaultHeadingId,
        defaultGstTreatment: into.defaultGstTreatment ?? from.defaultGstTreatment,
        defaultMoneyAccountId: into.defaultMoneyAccountId ?? from.defaultMoneyAccountId,
        updatedAt: at,
      }).where(and(eq(contacts.businessId, businessId), eq(contacts.id, intoId)));
      return contactFromRow(merged);
    },

    async replaceInvoiceLines(businessId, invoiceId, lines, now) {
      const db = databaseForOperation(database);
      try {
        await db.delete(invoiceLines).where(and(eq(invoiceLines.businessId, businessId), eq(invoiceLines.invoiceId, invoiceId)));
        if (lines.length === 0) return [];
        const at = new Date(now);
        await db.insert(invoiceLines).values(lines.map((line) => ({
          id: randomUUID(),
          businessId,
          invoiceId,
          lineNo: line.lineNo,
          description: line.description,
          quantity: String(line.quantity),
          netAmount: formatPence(line.netPence),
          gstAmount: formatPence(line.gstPence),
          gstTreatment: line.gstTreatment,
          headingId: line.headingId,
          confidence: line.confidence === null ? null : line.confidence.toFixed(4),
          createdAt: at,
          updatedAt: at,
        })));
        return lines.map((line) => ({ ...line }));
      } catch (error) {
        return mapDatabaseError(error);
      }
    },

    async listInvoiceLines(businessId, invoiceId) {
      const db = databaseForOperation(database);
      const rows = await db.select().from(invoiceLines).where(and(eq(invoiceLines.businessId, businessId), eq(invoiceLines.invoiceId, invoiceId))).orderBy(asc(invoiceLines.lineNo));
      return rows.map(lineFromRow);
    },
  };
}

export function newContactId(): string {
  return randomUUID();
}
