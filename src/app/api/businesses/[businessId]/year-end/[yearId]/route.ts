import { readOnce } from "../../../../../../db/read-once";
import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { yearEndDepsFor } from "../../../../../../modules/yearend/runtime";
import { getPersistenceContext } from "../../../../../../modules/persistence/repository-factory";
import { invalidYearEndRequest, yearEndErrorResponse, yearEndIdentityRequired, yearEndJson } from "../../../../../../modules/yearend/route-support";
import { createYearEndService } from "../../../../../../modules/yearend/service";
import { YearEndError } from "../../../../../../modules/yearend/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string; yearId: string }> };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** The year-end screen's data, for members with `read_finance`. */
async function read(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return yearEndIdentityRequired();
  try {
    const { businessId, yearId } = await context.params;
    const persistence = getPersistenceContext();
    const deps = yearEndDepsFor(persistence);
    const service = createYearEndService(deps);
    const id = businessId as BusinessId;
    // Reading starts with the capability check, so a stranger learns nothing, not even whether the year exists.
    const checks = await service.checks(id, actor, yearId);
    const year = await persistence.moneyRepository.findYear(yearId, id);
    if (!year) throw new YearEndError("YEAR_NOT_FOUND");
    const [unpaid, stock, bridge, register, apportionments, snapshot, opening] = await Promise.all([
      service.unpaid(id, actor, yearId), service.stock(id, actor, yearId), service.taxBridge(id, actor, yearId),
      service.assetRegister(id, actor, year.endDate), service.apportionments(id, actor, yearId), service.snapshot(id, actor, yearId),
      service.savedOpening(id, actor, yearId),
    ]);
    return yearEndJson({
      year: { id: year.id, startDate: year.startDate, endDate: year.endDate },
      checks, unpaid, stock, taxBridge: bridge, assets: register, apportionments, opening,
      snapshot: snapshot && { sha256: snapshot.sha256, valid: snapshot.valid, invalidatedAt: snapshot.invalidatedAt, approvedAt: snapshot.snapshot.approvedAt },
    });
  } catch (error) { return yearEndErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));

/** One action of the year-end questions, named in the body. Entering figures needs `edit_finance`; approving `approve_filing`; reopening `unlock_period`. */
export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return yearEndIdentityRequired();
  let body: unknown;
  try { body = await request.json(); } catch { return invalidYearEndRequest(); }
  if (!isRecord(body) || typeof body.action !== "string") return invalidYearEndRequest();
  try {
    const { businessId, yearId } = await context.params;
    const service = createYearEndService(yearEndDepsFor(getPersistenceContext()));
    const id = businessId as BusinessId;
    switch (body.action) {
      case "stock": return yearEndJson(await service.enterClosingStock(id, actor, yearId, body.closingPence as number));
      case "own_use": await service.recordOwnUseOfGoods(id, actor, yearId, body.marketValuePence as number); return yearEndJson({ ok: true });
      case "create_asset": return yearEndJson(await service.createAsset(id, actor, body.asset as never), 201);
      case "dispose_asset": return yearEndJson(await service.disposeAsset(id, actor, text(body.assetId) ?? "", { date: text(body.date) ?? "", proceedsPence: body.proceedsPence as number }));
      case "depreciation": return yearEndJson({ totalPence: await service.postDepreciation(id, actor, yearId) });
      case "allowances": return yearEndJson(await service.runCapitalAllowances(id, actor, yearId));
      case "confirm_assets": await service.confirmAssetsReviewed(id, actor, yearId, text(body.note)); return yearEndJson({ ok: true });
      case "confirm_unpaid": return yearEndJson(await service.confirmUnpaidLists(id, actor, yearId, text(body.note)));
      case "private_use": return yearEndJson(await service.applyPrivateUse(id, actor, yearId, body.input as never));
      case "coverage": await service.setCoverage(id, actor, yearId, body.input as never); return yearEndJson({ ok: true });
      case "confirm_apportionment": return yearEndJson(await service.confirmApportionment(id, actor, yearId, text(body.key) ?? ""));
      case "opening_position": return yearEndJson(await service.postOpeningPosition(id, actor, yearId, body.input as never));
      case "entertaining": await service.answerEntertaining(id, actor, yearId, body.allowable as boolean); return yearEndJson({ ok: true });
      case "approve": return yearEndJson(await service.approve(id, actor, yearId, { notes: isRecord(body.notes) ? (body.notes as Record<string, string>) : {} }));
      case "reopen": await service.reopen(id, actor, yearId, text(body.reason) ?? ""); return yearEndJson({ ok: true });
      default: return invalidYearEndRequest();
    }
  } catch (error) { return yearEndErrorResponse(error); }
}
