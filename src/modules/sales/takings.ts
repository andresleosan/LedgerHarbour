import { randomUUID } from "node:crypto";

import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import { createMovementsInTransaction } from "../accounting/money-service";
import { formatPence } from "../accounting/money";
import type { GstTreatment } from "../gst/contract";
import { splitGst } from "../gst/contract";
import { assertPeriodOpen } from "../ledger/contract";
import { emit } from "../registry/contract";
import { isDuplicateKey, refuseSavedBefore, takingKey } from "../shared/client-key";
import { audit, authorize, boundedText, isoDate, optionalClientKey, positivePence, todayOf, type SalesDependencies } from "./context";
import { takingsPosting } from "./posting";
import { SALES_SOURCES } from "./open-items";
import { SalesError, TAKING_KINDS, TAKING_METHODS, type Taking, type TakingKind, type TakingMethod } from "./types";

export interface TakingRowInput {
  method: TakingMethod;
  kind?: TakingKind;
  grossPence: number;
  /** What the owner says about GST on this money; standard when absent. Tips never carry GST. */
  gstTreatment?: GstTreatment;
  /** Required for a service charge: is it compulsory, and how is it passed to staff. */
  serviceChargeCompulsory?: boolean;
  serviceChargePassedToStaff?: string;
  notes?: string | null;
}

export interface RecordTakingsInput {
  date: string;
  /** The cash account that receives the cash rows. */
  cashAccountId?: string;
  /** The workbook heading the cash movement is filed under, normally the sales heading. */
  headingId?: string;
  rows: TakingRowInput[];
  /** Makes the request safe to repeat: the same key again returns the rows already made, with no second row, movement or ledger entry. */
  clientKey?: string;
  /** Tries whose answer was lost: one that did get through is told (`ALREADY_SAVED`) instead of recording more. */
  previousKeys?: string[];
}

function validateRow(row: TakingRowInput, index: number) {
  if (!TAKING_METHODS.includes(row?.method)) throw new SalesError("INVALID_SALES_REQUEST", `rows.${index}.method`);
  const kind = row.kind ?? "sales";
  if (!TAKING_KINDS.includes(kind)) throw new SalesError("INVALID_SALES_REQUEST", `rows.${index}.kind`);
  const grossPence = positivePence(row.grossPence, `rows.${index}.grossPence`);
  let compulsory: boolean | null = null;
  let passedToStaff: string | null = null;
  if (kind === "service_charge") {
    passedToStaff = typeof row.serviceChargePassedToStaff === "string" ? row.serviceChargePassedToStaff.trim() : "";
    if (typeof row.serviceChargeCompulsory !== "boolean" || !passedToStaff || passedToStaff.length > 500) throw new SalesError("SERVICE_CHARGE_ANSWERS_REQUIRED");
    compulsory = row.serviceChargeCompulsory;
  }
  return { method: row.method, kind, grossPence, compulsory, passedToStaff, treatment: row.gstTreatment, notes: boundedText(row.notes, `rows.${index}.notes`, 500, { optional: true }) };
}

/**
 * After the save, outside its transactions: each cash movement is announced, then matched to its takings so it is not counted
 * twice. A request that was cut before this finishes it when it is sent again; what is matched already is left alone.
 */
async function matchCash(businessId: BusinessId, rows: readonly Taking[], actorId: UserId, deps: SalesDependencies): Promise<void> {
  for (const taking of rows) {
    if (!taking.movementId || taking.voidedAt || (await deps.allocationReader.forMovement(businessId, taking.movementId)).length > 0) continue;
    const movement = await deps.money.findMovement(taking.movementId, businessId);
    if (!movement || movement.deletedAt !== null) continue;
    await emit({ kind: "movement_saved", businessId, movementId: movement.id }, actorId, { tenancy: deps.tenancy });
    await deps.allocationWriter.allocate(businessId, movement.id, [{ source: SALES_SOURCES.takings, itemId: taking.id, amountPence: taking.grossPence }], actorId);
  }
}

/** One day's (or week's) takings: a row per method and kind. Cash also lands in the cash account, once. */
export async function recordTakings(businessId: BusinessId, input: RecordTakingsInput, actor: OnboardingActor, deps: SalesDependencies): Promise<Taking[]> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const clientKey = optionalClientKey(input?.clientKey);
  const finished = async (rows: Taking[]) => { await matchCash(businessId, rows, context.actorId, deps); return rows; };
  if (clientKey) {
    const repeated = await deps.sales.findTakingsByClientKey(businessId, clientKey);
    if (repeated.length > 0) return finished(repeated);
  }
  await refuseSavedBefore(input?.previousKeys, async (key) => { const saved = (await deps.sales.findTakingsByClientKey(businessId, key)).filter((row) => !row.voidedAt); return saved.length > 0 ? finished(saved) : null; });
  const date = isoDate(input?.date);
  if (!Array.isArray(input.rows) || input.rows.length === 0 || input.rows.length > 50) throw new SalesError("INVALID_SALES_REQUEST", "rows");
  const rows = input.rows.map(validateRow);
  const hasCash = rows.some((row) => row.method === "cash");
  if (hasCash && (typeof input.cashAccountId !== "string" || !input.cashAccountId)) throw new SalesError("CASH_ACCOUNT_REQUIRED");
  if (hasCash && (typeof input.headingId !== "string" || !input.headingId)) throw new SalesError("INVALID_SALES_REQUEST", "headingId");
  await assertPeriodOpen(deps.ledger, businessId, date);
  const profile = await deps.profile.profileAt(businessId, date);

  const saved: Taking[] = [];
  const store = () => deps.money.transaction(() => deps.sales.transaction(async () => {
    const write = { businessId, actorId: context.actorId, tenancy: deps.tenancy, money: deps.money, headings: deps.headings, ledger: deps.ledger };
    for (const [index, row] of rows.entries()) {
      const treatment: GstTreatment = row.kind === "tip" ? "outside_scope" : row.treatment ?? "standard";
      const split = await splitGst({ profile, date, treatment, grossPence: row.grossPence });
      const now = new Date().toISOString();
      const id = randomUUID();
      let movementId: string | null = null;
      if (row.method === "cash") {
        const [movement] = await createMovementsInTransaction(write, [{
          accountId: input.cashAccountId!, date, narrative: row.kind === "sales" ? "Cash takings" : `Cash ${row.kind.replace("_", " ")}`,
          headingId: input.headingId!, amount: formatPence(row.grossPence), origin: "manual", sourceRef: `takings:${id}`,
        }]);
        movementId = movement.id;
      }
      const taking = await deps.sales.createTaking({
        id, businessId, clientKey: clientKey ? takingKey(clientKey, index) : null, takingDate: date, method: row.method, kind: row.kind, grossPence: row.grossPence, gstPence: split.gstPence, gstTreatment: treatment, movementId,
        serviceChargeCompulsory: row.compulsory, serviceChargePassedToStaff: row.passedToStaff, notes: row.notes, voidedAt: null, createdBy: context.actorId, createdAt: now, updatedAt: now,
      });
      await deps.ledger.post({ businessId, sourceKind: "takings", sourceId: id, date, narrative: `Takings ${row.method} ${row.kind.replace("_", " ")}`, lines: takingsPosting(taking) });
      await audit(deps, context, { type: "takings_recorded", entityId: id, metadata: { method: row.method, kind: row.kind, grossPence: row.grossPence } });
      saved.push(taking);
    }
  }));
  try {
    await store();
  } catch (error) {
    // Lost a race to another request with the same key: that request's rows are the answer.
    if (clientKey && isDuplicateKey(error)) {
      const repeated = await deps.sales.findTakingsByClientKey(businessId, clientKey);
      if (repeated.length > 0) return finished(repeated);
    }
    throw error;
  }

  return finished(saved);
}

/** Reverses a takings row. A cash row's movement must be deleted first, so the cash account and the ledger cannot disagree. */
export async function voidTaking(businessId: BusinessId, takingId: string, input: { date?: string }, actor: OnboardingActor, deps: SalesDependencies): Promise<Taking> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const date = input?.date === undefined ? todayOf(deps) : isoDate(input.date);
  return deps.sales.settling(businessId, async () => {
    const taking = typeof takingId === "string" ? await deps.sales.findTaking(businessId, takingId) : null;
    if (!taking) throw new SalesError("TAKING_NOT_FOUND");
    if (taking.voidedAt) return taking;
    if (taking.movementId) {
      const movement = await deps.money.findMovement(taking.movementId, businessId);
      if (movement && movement.deletedAt === null) throw new SalesError("TAKING_HAS_CASH_MOVEMENT");
    }
    if ((await deps.allocationReader.forItem(businessId, SALES_SOURCES.takings, taking.id)).length > 0) throw new SalesError("INVOICE_HAS_RECEIPTS", "takings already matched to a bank line");
    const now = new Date().toISOString();
    const saved = await deps.sales.saveTaking({ ...taking, voidedAt: now, updatedAt: now });
    await deps.ledger.voidSource(businessId, "takings", taking.id, date);
    await audit(deps, context, { type: "takings_voided", entityId: taking.id });
    return saved;
  });
}

export async function listTakings(businessId: BusinessId, actor: OnboardingActor, deps: SalesDependencies): Promise<Taking[]> {
  await authorize(businessId, actor, deps, "read_finance");
  return deps.sales.listTakings(businessId);
}
