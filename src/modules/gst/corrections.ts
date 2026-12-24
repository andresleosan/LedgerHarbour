import { randomUUID } from "node:crypto";

import type { AccountKey } from "../ledger/contract";
import { CONTROL } from "../ledger/standard-chart";
import { penceRuleAt } from "../rules/rules";
import { createOnce, idFromClientKey } from "../shared/client-key";
import type { BusinessId, UserId } from "../tenancy/types";
import { resolveGstDependencies, type GstDependencies } from "./deps";
import { gstPeriodContaining, type GstPeriod } from "./periods";
import type { GstAdjustment } from "./repository";
import { scanGst } from "./return";

export interface CorrectionInput {
  /** The filed period that held the error. */
  originalPeriod: GstPeriod;
  description: string;
  /** Signed pence: above zero means more GST is payable than was filed, below zero less. */
  gstEffectPence: number;
  /** The box that was wrong: 6 (GST on sales) or 7 (GST reclaimed). */
  box: 6 | 7;
  /** The day the correction is made; the return that holds it is the current return. */
  date: string;
  /**
   * Where the other side of the correction goes. Defaults to the suspense account so the owner must place it; the GST account
   * itself when the books hold the GST already (an entry made after filing) and only the return is missing it.
   */
  counterAccount?: AccountKey;
  /** Makes the request safe to repeat: the same key again returns the correction already recorded, with no second ledger entry. */
  clientKey?: string;
}

export class GstCorrectionError extends Error {
  readonly name = "GstCorrectionError";
  constructor(readonly code: "INVALID_CORRECTION") {
    super(code);
  }
}

/**
 * GST-8. A correction of the quarterly or monthly limit or less is carried to the current return: one entry of
 * source kind `gst_correction` in the current period, which the return reads like any other GST line. A larger one
 * adjusts no return: it stores the figures for a voluntary disclosure and waits for Revenue Jersey.
 */
export async function recordCorrection(
  businessId: BusinessId,
  input: CorrectionInput,
  actorId: UserId,
  overrides: Partial<GstDependencies> = {},
): Promise<GstAdjustment> {
  const deps = await resolveGstDependencies(overrides, ["ledger", "profiles", "allocations", "repository", "tenancy"]);
  const { clientKey } = input;
  const findByKey = () => deps.repository.findByClientKey(businessId, clientKey!);
  if (clientKey) {
    const repeated = await findByKey();
    if (repeated) return repeated;
  }
  return clientKey ? createOnce(findByKey, () => record(businessId, input, actorId, deps)) : record(businessId, input, actorId, deps);
}

async function record(businessId: BusinessId, input: CorrectionInput, actorId: UserId, deps: Pick<GstDependencies, "ledger" | "profiles" | "allocations" | "repository" | "tenancy">): Promise<GstAdjustment> {
  const { originalPeriod, gstEffectPence, box, date } = input;
  const description = input.description.trim();
  const valid = Number.isSafeInteger(gstEffectPence) && gstEffectPence !== 0 && (box === 6 || box === 7)
    && description.length >= 1 && description.length <= 500 && originalPeriod.from <= originalPeriod.to && originalPeriod.to < date;
  if (!valid) throw new GstCorrectionError("INVALID_CORRECTION");

  const profile = await deps.profiles.profileAt(businessId, date);
  const limit = await penceRuleAt(profile.gst.frequency === "monthly" ? "gst.error_limit_monthly" : "gst.error_limit_quarterly", date);
  const carried = Math.abs(gstEffectPence) <= limit;
  // With a client key the id comes from the key, so a request that lost a race posts the same ledger entry (a repeat of a posting is a no-op).
  const id = input.clientKey ? idFromClientKey(businessId, input.clientKey) : randomUUID();
  let adjustment: GstAdjustment;

  if (carried) {
    const current = gstPeriodContaining(date, profile.gst.frequency);
    const [entry] = (await deps.ledger.post({
      businessId,
      sourceKind: "gst_correction",
      sourceId: id,
      date,
      narrative: `GST correction for ${originalPeriod.from} to ${originalPeriod.to}`,
      lines: [
        { account: CONTROL.gst, debitPence: gstEffectPence < 0 ? -gstEffectPence : 0, creditPence: gstEffectPence > 0 ? gstEffectPence : 0, gstSide: box === 6 ? "sale" : "purchase" },
        { account: input.counterAccount ?? CONTROL.suspense, debitPence: gstEffectPence > 0 ? gstEffectPence : 0, creditPence: gstEffectPence < 0 ? -gstEffectPence : 0, memo: description },
      ],
    })).slice(-1);
    adjustment = await deps.repository.add({
      id, businessId, originalPeriodFrom: originalPeriod.from, originalPeriodTo: originalPeriod.to, description, gstEffectPence, box,
      route: "current_return", carriedPeriodFrom: current.from, carriedPeriodTo: current.to, disclosure: {}, journalEntryId: entry!.id, clientKey: input.clientKey ?? null, createdBy: actorId,
    });
  } else {
    const original = await scanGst(businessId, originalPeriod, deps);
    const inBooks = input.counterAccount === CONTROL.gst;
    // The books already hold it: what was filed is the box without the correction.
    const filedBoxPence = original.boxes[box - 1]! - (inBooks ? (box === 6 ? gstEffectPence : -gstEffectPence) : 0);
    adjustment = await deps.repository.add({
      id, businessId, originalPeriodFrom: originalPeriod.from, originalPeriodTo: originalPeriod.to, description, gstEffectPence, box,
      route: "revenue_jersey", carriedPeriodFrom: null, carriedPeriodTo: null, journalEntryId: null, clientKey: input.clientKey ?? null, createdBy: actorId,
      disclosure: {
        status: "awaiting_revenue_jersey",
        originalPeriod,
        box,
        figureInBooksPence: filedBoxPence,
        gstEffectPence,
        correctedFigurePence: box === 6 ? filedBoxPence + gstEffectPence : filedBoxPence - gstEffectPence,
        limitPence: limit,
        description,
      },
    });
  }

  await deps.tenancy.appendAuditEvent({
    businessId,
    actorId,
    type: "gst_correction_recorded",
    entityId: adjustment.id,
    metadata: { route: adjustment.route, box, gstEffectPence, originalPeriodFrom: originalPeriod.from, originalPeriodTo: originalPeriod.to },
  });
  return adjustment;
}

/** The owner records that the disclosure went to Revenue Jersey. */
export async function markCorrectionReported(
  businessId: BusinessId,
  adjustmentId: string,
  date: string,
  actorId: UserId,
  overrides: Partial<GstDependencies> = {},
): Promise<GstAdjustment | null> {
  const deps = await resolveGstDependencies(overrides, ["repository", "tenancy"]);
  const updated = await deps.repository.markReported(businessId, adjustmentId, date);
  if (updated) await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "gst_correction_reported", entityId: adjustmentId, metadata: { reportedOn: date } });
  return updated;
}
