import { askAhead } from "../../db/transaction-scope";
import { requireCapability } from "../permissions/authorize";
import { getInvoice, resolvePurchases, supplierGstEvidence, type Invoice, type InvoiceDependencies } from "../invoices/invoice-service";
import { resolveDefaultInvoiceRepository } from "../invoices/invoice-service";
import { settleLines, type ReadLine } from "./lines";
import { reviewReasons, type ReviewReason } from "./purchase-gst";
import {
  CONTACT_KINDS,
  normalizeContactName,
  PurchasesError,
  survivingContact,
  type Contact,
  type PurchaseLine,
  type PurchasesRepository,
} from "./repository";
import type { GstTreatment } from "../gst/contract";
import { requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId, UserId } from "../tenancy/types";
import type { Document, DocumentRepository } from "../documents/document-service";
import { resolveDefaultDocumentRepository } from "../invoices/invoice-service";

export type PurchasesDependencies = InvoiceDependencies & { purchases?: PurchasesRepository };

async function purchasesOf(input: PurchasesDependencies): Promise<PurchasesRepository> {
  const { purchases } = await resolvePurchases(input);
  if (!purchases) throw new PurchasesError("CONTACT_NOT_FOUND");
  return purchases;
}

/** The actor's id once the business is open to them for `capability`; every purchases service starts here (SEC-1). */
async function authorise(businessId: BusinessId, actor: OnboardingActor, capability: "read_finance" | "edit_finance", input: PurchasesDependencies): Promise<UserId> {
  const tenancy = input.tenancyRepository ?? defaultOnboardingRepository;
  const actorId = await resolveOnboardingActor(tenancy, actor);
  const business = askAhead(() => requireBusinessOperational(tenancy, businessId));
  const membership = await createTenantContext(tenancy).getMembership(actorId, businessId);
  if (membership?.status !== "active" || !membership.isActive) throw new PurchasesError("BUSINESS_ACCESS_DENIED");
  try {
    await business();
  } catch {
    throw new PurchasesError("INACTIVE_BUSINESS");
  }
  try {
    requireCapability(membership, capability);
  } catch {
    throw new PurchasesError("INSUFFICIENT_CAPABILITY");
  }
  return actorId;
}

/** Live contacts (merged ones are listed under the contact they were merged into). */
export async function listContacts(businessId: BusinessId, actor: OnboardingActor, input: PurchasesDependencies = {}): Promise<Contact[]> {
  await authorise(businessId, actor, "read_finance", input);
  return (await (await purchasesOf(input)).listContacts(businessId)).filter((contact) => contact.mergedIntoId === null);
}

export interface ContactPatch {
  name?: string;
  kind?: Contact["kind"];
  email?: string | null;
  gstNumber?: string | null;
  defaultHeadingId?: string | null;
  defaultGstTreatment?: GstTreatment | null;
  defaultMoneyAccountId?: string | null;
}

const GST_NUMBER_MAX = 40;

/** The owner's own edits to a contact: its name, GST number and defaults (CON-1). */
const CONTACT_DETAILS = ["name", "kind", "email", "gstNumber", "defaultHeadingId", "defaultGstTreatment", "defaultMoneyAccountId"] as const;

export async function updateContact(businessId: BusinessId, contactId: string, patch: ContactPatch, actor: OnboardingActor, input: PurchasesDependencies = {}): Promise<Contact> {
  const actorId = await authorise(businessId, actor, "edit_finance", input);
  const purchases = await purchasesOf(input);
  const current = await purchases.findContactById(businessId, contactId);
  if (!current || current.mergedIntoId) throw new PurchasesError("CONTACT_NOT_FOUND");
  const name = patch.name === undefined ? current.name : patch.name.trim();
  if (!name || name.length > 200 || (patch.kind !== undefined && !CONTACT_KINDS.includes(patch.kind)) || (patch.gstNumber?.length ?? 0) > GST_NUMBER_MAX) {
    throw new PurchasesError("INVALID_CONTACT");
  }
  const next: Contact = {
    ...current,
    name,
    normalizedName: normalizeContactName(name),
    kind: patch.kind ?? current.kind,
    email: patch.email === undefined ? current.email : patch.email?.trim() || null,
    gstNumber: patch.gstNumber === undefined ? current.gstNumber : patch.gstNumber?.trim() || null,
    defaultHeadingId: patch.defaultHeadingId === undefined ? current.defaultHeadingId : patch.defaultHeadingId,
    defaultGstTreatment: patch.defaultGstTreatment === undefined ? current.defaultGstTreatment : patch.defaultGstTreatment,
    defaultMoneyAccountId: patch.defaultMoneyAccountId === undefined ? current.defaultMoneyAccountId : patch.defaultMoneyAccountId,
    updatedAt: new Date().toISOString(),
  };
  const saved = await purchases.updateContact(next);
  // Which details, never what they say: the record of activity is read by more people than the contact's own page.
  const fields = CONTACT_DETAILS.filter((field) => current[field] !== next[field]);
  if (fields.length > 0) await (input.tenancyRepository ?? defaultOnboardingRepository).appendAuditEvent({ businessId, actorId, type: "contact_changed", entityId: contactId, metadata: { fields } });
  return saved;
}

/**
 * Merges two spellings of one business into `intoId`: invoices of both list under it and the old spelling
 * keeps finding it on later documents. The merge writes an audit event (CTL-2).
 */
export async function mergeContacts(businessId: BusinessId, fromId: string, intoId: string, actor: OnboardingActor, input: PurchasesDependencies = {}): Promise<Contact> {
  const actorId = await authorise(businessId, actor, "edit_finance", input);
  const purchases = await purchasesOf(input);
  const tenancy: OnboardingRepository = input.tenancyRepository ?? defaultOnboardingRepository;
  const merged = await purchases.mergeContacts(businessId, fromId, intoId, new Date().toISOString());
  await tenancy.appendAuditEvent({ businessId, actorId, type: "contact_merged", entityId: fromId, metadata: { intoId } });
  const survivor = await purchases.findContactById(businessId, intoId);
  return survivor ?? merged;
}

/** Every invoice of a contact, including those filed under spellings merged into it. */
export async function listContactInvoices(businessId: BusinessId, contactId: string, actor: OnboardingActor, input: PurchasesDependencies = {}): Promise<Invoice[]> {
  await authorise(businessId, actor, "read_finance", input);
  const purchases = await purchasesOf(input);
  const target = await survivingContact(purchases, businessId, contactId);
  if (!target) throw new PurchasesError("CONTACT_NOT_FOUND");
  const invoices = input.invoices ?? resolveDefaultInvoiceRepository();
  const result: Invoice[] = [];
  for (const invoice of await invoices.listByBusinessId(businessId)) {
    if (!invoice.contactId) continue;
    if ((await survivingContact(purchases, businessId, invoice.contactId))?.id === target.id) result.push(invoice);
  }
  return result.sort((left, right) => (left.invoiceDate ?? "").localeCompare(right.invoiceDate ?? "") || left.id.localeCompare(right.id));
}

/**
 * Replaces the invoice's lines with the owner's corrected ones, or clears them with `[]` to approve on the
 * document total alone. Settled the same way as a reading: the document's GST wins by up to a penny a line.
 */
export async function saveInvoiceLines(invoiceId: string, lines: readonly ReadLine[], actor: OnboardingActor, input: PurchasesDependencies = {}): Promise<PurchaseLine[]> {
  const actorId = await resolveOnboardingActor(input.tenancyRepository ?? defaultOnboardingRepository, actor);
  const invoice = await getInvoice(invoiceId as never, actorId, input);
  await authorise(invoice.businessId, actorId, "edit_finance", input);
  if (invoice.reviewState === "approved" || invoice.voidedAt) throw new PurchasesError("INVALID_LINES");
  const purchases = await purchasesOf(input);
  const check = settleLines(lines.map((line) => ({ ...line, confidence: 1 })), { gst: invoice.taxAmount, total: invoice.total });
  const stored = check.status === "no_lines" ? [] : check.lines;
  return purchases.replaceInvoiceLines(invoice.businessId, invoice.id, stored, new Date().toISOString());
}

export interface PurchaseDetail {
  lines: PurchaseLine[];
  reasons: ReviewReason[];
  contact: Contact | null;
}

/** What the review screen needs beyond the invoice: its lines, why it cannot be approved yet, and its supplier. */
export async function getPurchaseDetail(invoiceId: string, actor: OnboardingActor, input: PurchasesDependencies = {}): Promise<PurchaseDetail> {
  const actorId = await resolveOnboardingActor(input.tenancyRepository ?? defaultOnboardingRepository, actor);
  const invoice = await getInvoice(invoiceId as never, actorId, input);
  const { purchases, profileReader } = await resolvePurchases(input);
  if (!purchases) return { lines: [], reasons: [], contact: null };
  const lines = await purchases.listInvoiceLines(invoice.businessId, invoice.id);
  const codings = await (input.codings ?? (await import("../invoices/invoice-coding-repository")).resolveInvoiceCodingRepository(input.invoices ?? resolveDefaultInvoiceRepository())).list(invoice.businessId, invoice.id);
  const profile = await profileReader.profileAt(invoice.businessId, invoice.invoiceDate ?? new Date().toISOString().slice(0, 10));
  return {
    lines,
    reasons: invoice.reviewState === "approved" ? [] : await reviewReasons({ invoice: { ...invoice, supplierGstNumber: await supplierGstEvidence(invoice, purchases) }, lines, codings, profile }),
    contact: invoice.contactId ? await survivingContact(purchases, invoice.businessId, invoice.contactId) : null,
  };
}

/** Other documents (EVI-5): loan agreements, licences and the like, newest first, optionally of one year. */
export async function listOtherDocuments(
  businessId: BusinessId,
  actor: OnboardingActor,
  filter: { year?: number } = {},
  input: PurchasesDependencies & { documentRepository?: DocumentRepository } = {},
): Promise<Document[]> {
  await authorise(businessId, actor, "read_finance", input);
  const documents = input.documentRepository ?? resolveDefaultDocumentRepository();
  return (await documents.listByBusinessId(businessId))
    .filter((document) => document.documentType !== undefined && (filter.year === undefined || document.documentYear === filter.year))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}
