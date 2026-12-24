import { createHash } from "node:crypto";

import { askAhead } from "../../db/transaction-scope";
import { AuthorizationError, requireCapability } from "../permissions/authorize";
import type { Capability } from "../permissions/capabilities";
import { renderPdf } from "../pdf/render";
import { PROFILE_ERROR_CODES, ProfileError } from "../profile/errors";
import { readIdentifiers, setObligationStatus, type IdentifierRead } from "../profile/service";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId, UserId } from "../tenancy/types";
import { toCsv } from "../shared/csv";
import { canonicalJson, yearSnapshot } from "../yearend/close";
import { YearEndError } from "../yearend/types";
import type { BuildContext } from "./builder";
import { runtimeFilingDeps, type FilingDeps } from "./deps";
import { ruleTableBlocks } from "./layout";
import { findObligationPeriod, normalisePackKind, obligationKindFor } from "./obligations";
import { builderFor } from "./kinds";
import { FILING_ERROR_CODES, FilingError, type BuiltPack, type FigureChange, type PackFigure, type PackKind, type StoredPack } from "./types";

const PERIOD_KEY = /^[A-Za-z0-9_-]{1,50}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const IDENTIFIERS_FIGURE = "identifiers";
export const YEAR_BASIS_FIGURE = "year_snapshot";
export const BLOCKERS_FIGURE = "blockers";
const NOT_APPROVED = "not approved";

/** The FilingPack of the plan: a stored pack whose `status` already reflects whether its year was reopened. */
export type FilingPack = StoredPack;

export async function authorizeFiling(businessId: unknown, actor: OnboardingActor, capability: Capability, overrides: Partial<FilingDeps> = {}) {
  const deps = completeDeps(overrides) ? overrides : { ...runtimeFilingDeps(), ...overrides };
  const actorId = await resolveOnboardingActor(deps.tenancy, actor);
  if (typeof businessId !== "string" || !businessId.trim()) throw new FilingError(FILING_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  try {
    const asked = askAhead(() => createTenantContext(deps.tenancy).getMembership(actorId, businessId as BusinessId));
    await requireBusinessOperational(deps.tenancy, businessId as BusinessId);
    const membership = await asked();
    if (!membership) throw new FilingError(FILING_ERROR_CODES.BUSINESS_ACCESS_DENIED);
    requireCapability(membership, capability);
    return { businessId: businessId as BusinessId, actorId, deps, membership };
  } catch (error) {
    if (error instanceof FilingError) throw error;
    if (error instanceof BusinessLifecycleError) throw new FilingError(error.code === LIFECYCLE_ERROR_CODES.INACTIVE_BUSINESS ? FILING_ERROR_CODES.INACTIVE_BUSINESS : FILING_ERROR_CODES.BUSINESS_ACCESS_DENIED);
    if (error instanceof AuthorizationError) throw new FilingError(error.code === "CAPABILITY_REQUIRED" ? FILING_ERROR_CODES.INSUFFICIENT_CAPABILITY : FILING_ERROR_CODES.BUSINESS_ACCESS_DENIED);
    throw error;
  }
}

/** A caller that passes every dependency never touches the runtime context. */
function completeDeps(overrides: Partial<FilingDeps>): overrides is FilingDeps {
  return Boolean(overrides.repository && overrides.tenancy && overrides.yearEnd && overrides.gst && overrides.reports && overrides.ledger && overrides.payroll && overrides.profile && overrides.documents && overrides.storage && overrides.money && overrides.workbook && overrides.today);
}

const hashOf = (pack: Pick<StoredPack, "pdf" | "csv" | "figures">): string =>
  createHash("sha256").update(pack.pdf ?? new Uint8Array()).update("\n").update(pack.csv ?? "").update("\n").update(canonicalJson(pack.figures)).digest("hex");

/** What makes two builds the same pack: the figures and what they rest on, never the bytes of a render. */
const contentKey = (pack: Pick<StoredPack, "figures" | "ruleRows" | "evidenceIds" | "officialUrl" | "payByDate" | "payPence" | "financialYearId">): string =>
  canonicalJson({ figures: pack.figures, ruleRows: pack.ruleRows, evidenceIds: [...pack.evidenceIds].sort(), officialUrl: pack.officialUrl, payByDate: pack.payByDate, payPence: pack.payPence, financialYearId: pack.financialYearId });

export function figureValue(pack: Pick<StoredPack, "figures">, key: string): PackFigure["value"] | undefined {
  return pack.figures.find((figure) => figure.key === key)?.value;
}

/** What changed from the version before to this one, in the order of the newer pack, then what was dropped. */
export function changesBetween(before: Pick<StoredPack, "figures">, after: Pick<StoredPack, "figures">): FigureChange[] {
  const previous = new Map(before.figures.map((figure) => [figure.key, figure]));
  const changes: FigureChange[] = [];
  for (const figure of after.figures) {
    const old = previous.get(figure.key);
    if (!old || old.value !== figure.value) changes.push({ key: figure.key, label: figure.label, before: old?.value, after: figure.value });
    previous.delete(figure.key);
  }
  for (const [key, old] of previous) changes.push({ key, label: old.label, before: old.value, after: undefined });
  return changes;
}

/** Whether the pack prints identifiers in full (so its files need the identifier capability). */
export const printsIdentifiersInFull = (pack: Pick<StoredPack, "figures">): boolean => figureValue(pack, IDENTIFIERS_FIGURE) === "shown";

/**
 * FIL-13 and YE-10. A pack is valid while the approved year it was built on stands. PostgreSQL stamps the rows of a reopened
 * year; memory mode only stamps the snapshot, so both read the snapshot, and a year approved again is a new snapshot, so the
 * old pack stays invalid. A stale pack is stamped here, so it stays invalid once read.
 */
export async function withEffectiveStatus(deps: FilingDeps, pack: StoredPack): Promise<StoredPack> {
  if (pack.status === "invalid" || !pack.financialYearId) return pack;
  const basis = figureValue(pack, YEAR_BASIS_FIGURE);
  if (typeof basis !== "string") return pack;
  let current: Awaited<ReturnType<typeof yearSnapshot>> = null;
  try {
    current = await yearSnapshot(deps.yearEnd, pack.businessId as BusinessId, pack.financialYearId);
  } catch (error) {
    if (!(error instanceof YearEndError)) throw error;
  }
  // Built before the year was approved: it stands unless the year was approved and then reopened, as PostgreSQL stamps it.
  if (basis === NOT_APPROVED ? !current || current.valid : current !== null && current.valid && current.sha256 === basis) return pack;
  const reason = "Year reopened: the figures this pack rests on have changed.";
  const at = new Date().toISOString();
  await deps.repository.markInvalid(pack.businessId as BusinessId, pack.id, reason, at);
  return { ...pack, status: "invalid", invalidatedAt: at, invalidReason: reason };
}

function checkRequest(kind: unknown, periodKey: unknown): { kind: PackKind; periodKey: string } {
  const resolved = typeof kind === "string" ? normalisePackKind(kind) : null;
  if (!resolved || typeof periodKey !== "string" || !PERIOD_KEY.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  return { kind: resolved, periodKey };
}

function context(businessId: BusinessId, kind: PackKind, periodKey: string, actorId: UserId, deps: FilingDeps): BuildContext {
  let identifiers: Promise<IdentifierRead> | null = null;
  return {
    businessId, kind, periodKey, actorId, deps, today: deps.today(),
    identifiers: () => (identifiers ??= readIdentifiers(businessId, actorId, deps.profile)),
  };
}

/** The figures every pack carries on top of its kind's: whether identifiers are shown, and the approved year it rests on. */
async function framed(deps: FilingDeps, businessId: BusinessId, built: BuiltPack): Promise<PackFigure[]> {
  const figures = [...built.figures];
  if (built.identifiers !== "none") figures.push({ key: IDENTIFIERS_FIGURE, label: "Identifiers on the sheet", kind: "text", value: built.identifiers });
  if (built.financialYearId) {
    const snapshot = await yearSnapshot(deps.yearEnd, businessId, built.financialYearId);
    figures.push({ key: YEAR_BASIS_FIGURE, label: "Year approval (hash)", kind: "text", value: snapshot?.valid ? snapshot.sha256 : NOT_APPROVED });
  }
  if (built.warnings.length > 0) figures.push({ key: "warnings", label: "Notes", kind: "text", value: built.warnings.join(" ") });
  if (built.blockers.length > 0) figures.push({ key: BLOCKERS_FIGURE, label: "Not ready", kind: "text", value: built.blockers.join(" ") });
  return figures;
}

async function render(built: BuiltPack, figures: PackFigure[], version: number): Promise<{ pdf: Uint8Array; csv: string }> {
  const warnings = [...built.blockers.map((text) => `Not ready: ${text}`), ...built.warnings.map((text) => `Note: ${text}`)].map((text) => ({ type: "paragraph" as const, text }));
  const pdf = await renderPdf({
    title: built.title,
    blocks: [
      ...built.blocks,
      ...warnings,
      ...ruleTableBlocks(built.ruleRows),
      { type: "paragraph", text: `Version ${version}. These figures come from your records; you file the return yourself and nothing is sent for you.` },
    ],
  });
  return { pdf, csv: toCsv(built.csvRows) };
}

/**
 * FIL-1 to FIL-13. Builds the pack of one kind and period from the books. The same figures give the pack that exists; a
 * draft whose figures changed is rewritten in place; a change after approval, or to an invalid pack, is a new version
 * linked to the old one. Needs `edit_finance`.
 */
export async function buildPack(businessId: BusinessId, kindName: string, periodKey: string, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<FilingPack> {
  const { kind, periodKey: key } = checkRequest(kindName, periodKey);
  const { actorId, deps } = await authorizeFiling(businessId, actor, "edit_finance", overrides);
  const built = await (deps.builders?.[kind] ?? builderFor(kind)).build(context(businessId, kind, key, actorId, deps));
  const figures = await framed(deps, businessId, built);

  const obligationKind = obligationKindFor(kind);
  const period = obligationKind ? await findObligationPeriod(deps, businessId, obligationKind, key) : null;
  const latestStored = await deps.repository.latestVersion(businessId, kind, key);
  const latest = latestStored ? await withEffectiveStatus(deps, latestStored) : null;

  const candidate = { figures, ruleRows: built.ruleRows, evidenceIds: built.evidenceIds, officialUrl: built.officialUrl, payByDate: built.payByDate, payPence: built.payPence, financialYearId: built.financialYearId };
  if (latest && latest.status !== "invalid" && contentKey(latest) === contentKey(candidate)) return latest;

  const version = latest?.status === "draft" ? latest.version : (latest?.version ?? 0) + 1;
  const { pdf, csv } = await render(built, figures, version);
  const files = { figures, pdf, csv, ruleRows: built.ruleRows, evidenceIds: [...built.evidenceIds].sort(), officialUrl: built.officialUrl, payByDate: built.payByDate, payPence: built.payPence, financialYearId: built.financialYearId, obligationPeriodId: period?.id ?? null, builtBy: actorId };
  const sha256 = hashOf({ pdf, csv, figures });

  let saved: StoredPack | null = null;
  if (latest?.status === "draft") saved = await deps.repository.updateDraft(businessId, latest.id, { ...files, sha256 });
  saved ??= await deps.repository.insertPack({ businessId, kind, periodKey: key, version: (latest?.version ?? 0) + 1, previousPackId: latest?.id ?? null, ...files, sha256 });
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "filing_pack_built", entityId: saved.id, metadata: { kind, periodKey: key, version: saved.version, sha256: saved.sha256 } });
  return saved;
}

async function loadPack(deps: FilingDeps, businessId: BusinessId, packId: unknown): Promise<StoredPack> {
  const stored = typeof packId === "string" && packId ? await deps.repository.findPack(businessId, packId) : null;
  if (!stored) throw new FilingError(FILING_ERROR_CODES.NOT_FOUND);
  return withEffectiveStatus(deps, stored);
}

/** Moves the obligation of a pack, mapping the profile's refusals to ours. */
async function moveObligation(deps: FilingDeps, pack: StoredPack, status: "approved" | "filed" | "paid", meta: Parameters<typeof setObligationStatus>[4]): Promise<void> {
  const obligationKind = obligationKindFor(pack.kind);
  if (!obligationKind) throw new FilingError(FILING_ERROR_CODES.NO_OBLIGATION);
  if (!(await findObligationPeriod(deps, pack.businessId as BusinessId, obligationKind, pack.periodKey))) throw new FilingError(FILING_ERROR_CODES.NO_OBLIGATION);
  try {
    await setObligationStatus(pack.businessId as BusinessId, obligationKind, pack.periodKey, status, meta, deps.profile);
  } catch (error) {
    if (error instanceof ProfileError && error.code === PROFILE_ERROR_CODES.INVALID_TRANSITION) throw new FilingError(FILING_ERROR_CODES.INVALID_STATE);
    if (error instanceof ProfileError && error.code === PROFILE_ERROR_CODES.PERIOD_NOT_FOUND) throw new FilingError(FILING_ERROR_CODES.NO_OBLIGATION);
    throw error;
  }
}

/**
 * CTL-3. Freezes a draft: its PDF, CSV and hash stay as generated, the stored files must still match their hash, and the
 * obligation becomes `approved`. Needs `approve_filing`. Approving an approved pack returns it.
 */
export async function approvePack(businessId: BusinessId, packId: string, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<FilingPack> {
  const { actorId, deps } = await authorizeFiling(businessId, actor, "approve_filing", overrides);
  const pack = await loadPack(deps, businessId, packId);
  if (pack.status === "approved") return pack;
  if (pack.status !== "draft") throw new FilingError(FILING_ERROR_CODES.INVALID_STATE, { status: pack.status });
  if (hashOf(pack) !== pack.sha256) throw new FilingError(FILING_ERROR_CODES.HASH_MISMATCH);
  const blockers = figureValue(pack, BLOCKERS_FIGURE);
  if (typeof blockers === "string") throw new FilingError(FILING_ERROR_CODES.NOT_READY, { blockers });
  if (figureValue(pack, IDENTIFIERS_FIGURE) === "masked") throw new FilingError(FILING_ERROR_CODES.IDENTIFIERS_MASKED);
  // The obligation is looked up first: a pack that has none to move must not be left approved with no record.
  const obligationKind = obligationKindFor(pack.kind);
  if (obligationKind && !(await findObligationPeriod(deps, businessId, obligationKind, pack.periodKey))) throw new FilingError(FILING_ERROR_CODES.NO_OBLIGATION);
  const approved = await deps.repository.approve(businessId, pack.id, actorId, new Date().toISOString());
  if (!approved) throw new FilingError(FILING_ERROR_CODES.INVALID_STATE);
  if (obligationKind) await moveObligation(deps, approved, "approved", { actorId });
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "filing_pack_approved", entityId: approved.id, metadata: { kind: approved.kind, periodKey: approved.periodKey, version: approved.version, sha256: approved.sha256 } });
  return approved;
}

async function checkedDocument(deps: FilingDeps, businessId: BusinessId, documentId: unknown): Promise<string | null> {
  if (documentId === undefined || documentId === null || documentId === "") return null;
  const found = typeof documentId === "string" ? await deps.documents.findById(documentId) : null;
  if (!found || found.businessId !== businessId) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  return found.id;
}

function checkedDate(value: unknown): string {
  if (typeof value !== "string" || !ISO_DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  return value;
}

function checkedReference(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 200) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  return value.trim();
}

async function requireApproved(deps: FilingDeps, businessId: BusinessId, packId: string): Promise<StoredPack> {
  const pack = await loadPack(deps, businessId, packId);
  if (pack.status !== "approved") throw new FilingError(FILING_ERROR_CODES.INVALID_STATE, { status: pack.status });
  return pack;
}

export interface FiledInput {
  filedOn: string;
  reference?: string | null;
  /** The confirmation the authority gave, an uploaded document of this business. */
  documentId?: string | null;
}

/** FIL-13. Records that the owner filed an approved pack: date, reference and the confirmation document. Needs `edit_finance`. */
export async function recordFiled(businessId: BusinessId, packId: string, actor: OnboardingActor, input: FiledInput, overrides: Partial<FilingDeps> = {}): Promise<FilingPack> {
  const { actorId, deps } = await authorizeFiling(businessId, actor, "edit_finance", overrides);
  const filedOn = checkedDate(input.filedOn);
  const reference = checkedReference(input.reference);
  const documentId = await checkedDocument(deps, businessId, input.documentId);
  const pack = await requireApproved(deps, businessId, packId);
  await moveObligation(deps, pack, "filed", { actorId, filedOn, filedReference: reference, filedDocumentId: documentId });
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "filing_recorded_filed", entityId: pack.id, metadata: { kind: pack.kind, periodKey: pack.periodKey, version: pack.version, filedOn } });
  return pack;
}

export interface PaidInput {
  paidOn: string;
  reference?: string | null;
  documentId?: string | null;
  /** What was paid, in pence; kept in the audit trail beside the date. */
  amountPence?: number | null;
}

/** FIL-13. Records the payment, separately from the filing. Needs `edit_finance`. */
export async function recordPaid(businessId: BusinessId, packId: string, actor: OnboardingActor, input: PaidInput, overrides: Partial<FilingDeps> = {}): Promise<FilingPack> {
  const { actorId, deps } = await authorizeFiling(businessId, actor, "edit_finance", overrides);
  const paidOn = checkedDate(input.paidOn);
  const reference = checkedReference(input.reference);
  const documentId = await checkedDocument(deps, businessId, input.documentId);
  const amount = input.amountPence ?? null;
  if (amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  const pack = await requireApproved(deps, businessId, packId);
  await moveObligation(deps, pack, "paid", { actorId, paidOn, paidReference: reference, paidDocumentId: documentId });
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "filing_recorded_paid", entityId: pack.id, metadata: { kind: pack.kind, periodKey: pack.periodKey, version: pack.version, paidOn, amountPence: amount ?? pack.payPence } });
  return pack;
}

export interface PackView {
  pack: Omit<StoredPack, "pdf" | "csv"> & { hasFiles: boolean; printsIdentifiers: boolean };
  /** The change from the version before, empty for version 1. */
  changes: FigureChange[];
  versions: Array<{ id: string; version: number; status: StoredPack["status"]; createdAt: string }>;
  obligation: { status: string; dueDate: string; filedOn: string | null; filedReference: string | null; filedDocumentId: string | null; paidOn: string | null; paidReference: string | null; paidDocumentId: string | null } | null;
}

export function summarise(pack: StoredPack): PackView["pack"] {
  const { pdf, csv, ...rest } = pack;
  return { ...rest, hasFiles: pdf !== null && csv !== null, printsIdentifiers: printsIdentifiersInFull(pack) };
}

/** One pack for the screen: its figures, what changed from the version before, and the filing record. Needs `read_finance`. */
export async function getPack(businessId: BusinessId, packId: string, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<PackView> {
  const { deps } = await authorizeFiling(businessId, actor, "read_finance", overrides);
  const pack = await loadPack(deps, businessId, packId);
  const previous = pack.previousPackId ? await deps.repository.findPack(businessId, pack.previousPackId) : null;
  const obligationKind = obligationKindFor(pack.kind);
  const period = obligationKind ? await deps.profile.repository.findPeriod(businessId, obligationKind, pack.periodKey) : null;
  const all = (await deps.repository.listPackOutlines(businessId, { kind: pack.kind })).filter((candidate) => candidate.periodKey === pack.periodKey);
  return {
    pack: summarise(pack),
    changes: previous ? changesBetween(previous, pack) : [],
    versions: all.sort((a, b) => a.version - b.version).map((candidate) => ({ id: candidate.id, version: candidate.version, status: candidate.status, createdAt: candidate.createdAt })),
    obligation: period && {
      status: period.status, dueDate: period.dueDate, filedOn: period.filedOn, filedReference: period.filedReference, filedDocumentId: period.filedDocumentId,
      paidOn: period.paidOn, paidReference: period.paidReference, paidDocumentId: period.paidDocumentId,
    },
  };
}

/** Every pack of the business, newest first, with its effective status. Needs `read_finance`. */
export async function listPacks(businessId: BusinessId, actor: OnboardingActor, filter: { kind?: string } = {}, overrides: Partial<FilingDeps> = {}): Promise<Array<PackView["pack"]>> {
  const { deps } = await authorizeFiling(businessId, actor, "read_finance", overrides);
  const kind = filter.kind === undefined ? undefined : normalisePackKind(filter.kind) ?? undefined;
  if (filter.kind !== undefined && !kind) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  const stored = await deps.repository.listPackOutlines(businessId, kind ? { kind } : {});
  return (await Promise.all(stored.map((pack) => withEffectiveStatus(deps, pack)))).map(summarise);
}

export type PackFile = { format: "pdf" | "csv"; bytes: Uint8Array | string; contentType: string; fileName: string };

/**
 * CTL-3. The pack as it was generated, still downloadable after the year moves on. A pack that prints identifiers in full
 * needs `read_payroll_identifiers`, the capability that shows them anywhere else. Every download is audited.
 */
export async function downloadPack(businessId: BusinessId, packId: string, format: string, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<PackFile> {
  if (format !== "pdf" && format !== "csv") throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  const { actorId, deps } = await authorizeFiling(businessId, actor, "read_finance", overrides);
  const pack = await loadPack(deps, businessId, packId);
  if (printsIdentifiersInFull(pack)) await authorizeFiling(businessId, actorId, "read_payroll_identifiers", overrides);
  if (hashOf(pack) !== pack.sha256) throw new FilingError(FILING_ERROR_CODES.HASH_MISMATCH);
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "filing_pack_exported", entityId: pack.id, metadata: { kind: pack.kind, periodKey: pack.periodKey, version: pack.version, format } });
  const name = `${pack.kind}-${pack.periodKey}-v${pack.version}`;
  return format === "pdf"
    ? { format, bytes: pack.pdf ?? new Uint8Array(), contentType: "application/pdf", fileName: `${name}.pdf` }
    : { format, bytes: pack.csv ?? "", contentType: "text/csv; charset=utf-8", fileName: `${name}.csv` };
}
