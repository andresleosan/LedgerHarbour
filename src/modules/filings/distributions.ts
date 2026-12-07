import { MAX_PENCE } from "../accounting/money";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { FilingDeps } from "./deps";
import { VOUCHER_NOTICE } from "./kinds/distributions";
import { authorizeFiling } from "./pack";
import type { Distribution } from "./repository";
import { FILING_ERROR_CODES, FilingError } from "./types";

export { VOUCHER_NOTICE };

export interface DistributionInput {
  /** ISO date the distribution was made. */
  date: string;
  shareholderName: string;
  /** Integer pence, above zero. */
  amountPence: number;
  /** A document of this business: the voucher. */
  voucherDocumentId?: string | null;
  notes?: string | null;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const moved = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return moved.toISOString().slice(0, 10) === value;
}

const invalid = (field: string) => new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { field });

/**
 * FIL-6. Records a distribution to a shareholder, with date and amount only: no tax is worked out. The same date,
 * shareholder, amount and notes recorded again returns the row that exists. Needs `edit_finance`.
 */
export async function recordDistribution(businessId: BusinessId, actor: OnboardingActor, input: DistributionInput, overrides: Partial<FilingDeps> = {}): Promise<Distribution> {
  const { actorId, deps } = await authorizeFiling(businessId, actor, "edit_finance", overrides);
  if (!input || typeof input !== "object") throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  if (!isCalendarDate(input.date)) throw invalid("date");
  if (!Number.isSafeInteger(input.amountPence) || input.amountPence <= 0 || input.amountPence > MAX_PENCE) throw invalid("amountPence");
  const shareholderName = typeof input.shareholderName === "string" ? input.shareholderName.trim() : "";
  if (shareholderName.length < 1 || shareholderName.length > 200) throw invalid("shareholderName");
  if (input.notes !== undefined && input.notes !== null && typeof input.notes !== "string") throw invalid("notes");
  const notes = typeof input.notes === "string" ? input.notes.trim() || null : null;
  if (notes !== null && notes.length > 500) throw invalid("notes");
  let voucherDocumentId: string | null = null;
  if (input.voucherDocumentId !== undefined && input.voucherDocumentId !== null) {
    if (typeof input.voucherDocumentId !== "string" || !input.voucherDocumentId) throw invalid("voucherDocumentId");
    const document = await deps.documents.findById(input.voucherDocumentId);
    if (!document || document.businessId !== businessId) throw invalid("voucherDocumentId");
    voucherDocumentId = document.id;
  }

  const existing = (await deps.repository.listDistributions(businessId, { from: input.date, to: input.date }))
    .find((row) => row.date === input.date && row.shareholderName === shareholderName && row.amountPence === input.amountPence && row.notes === notes);
  if (existing) return existing;

  const row = await deps.repository.addDistribution({ businessId, date: input.date, shareholderName, amountPence: input.amountPence, voucherDocumentId, notes, createdBy: actorId });
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "distribution_recorded", entityId: row.id, metadata: { date: row.date, amountPence: row.amountPence } });
  return row;
}

/** The distributions recorded for a business, oldest first, optionally inside a range. Needs `read_finance`. */
export async function listDistributionRecords(businessId: BusinessId, actor: OnboardingActor, range?: { from: string; to: string }, overrides: Partial<FilingDeps> = {}): Promise<Distribution[]> {
  const { deps } = await authorizeFiling(businessId, actor, "read_finance", overrides);
  if (range && (!isCalendarDate(range.from) || !isCalendarDate(range.to) || range.from > range.to)) throw invalid("range");
  return deps.repository.listDistributions(businessId, range);
}
