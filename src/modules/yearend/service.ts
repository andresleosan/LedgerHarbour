import { requireHeadingCapability } from "../accounting/heading-service";
import { resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import type { Capability } from "../permissions/capabilities";
import type { BusinessId, UserId } from "../tenancy/types";
import { assetRegister, createAsset, disposeAsset, postDepreciation, type NewAsset } from "./assets";
import { confirmUnpaidSuppliers } from "../purchases/open-items";
import { approveYear, openingPositionFor, reopenYear, yearSnapshot } from "./close";
import { confirmAssetsReviewed } from "./close-checks";
import type { YearEndDeps } from "./deps";
import { postOpeningPosition, savedOpeningPosition, type OpeningPositionInput } from "./opening-position";
import { applyPrivateUse } from "./private-use";
import { confirmApportionment, proposeYearApportionments, setCoverage } from "./prepayments";
import { enterClosingStock, recordOwnUseOfGoods, stockPosition } from "./stock";
import { runCapitalAllowances, taxBridge } from "./tax-bridge";
import { confirmUnpaidLists, yearEndUnpaid } from "./unpaid";
import { YearEndError } from "./types";

/**
 * The year-end operations with their authorisation: reading needs `read_finance`, entering figures `edit_finance`,
 * approving the year `approve_filing` and reopening it `unlock_period`. Every call names the actor and the business.
 */
export function createYearEndService(deps: YearEndDeps) {
  const guard = async (businessId: BusinessId, actor: OnboardingActor, capability: Capability): Promise<UserId> => {
    if (typeof businessId !== "string" || !businessId.trim()) throw new YearEndError("INVALID_INPUT", "Business is required.");
    const actorId = await resolveOnboardingActor(deps.tenancy, actor);
    await requireHeadingCapability(businessId, actorId, deps.tenancy, capability);
    return actorId;
  };
  const read = <A extends unknown[], R>(run: (businessId: BusinessId, ...args: A) => Promise<R>) =>
    async (businessId: BusinessId, actor: OnboardingActor, ...args: A): Promise<R> => { await guard(businessId, actor, "read_finance"); return run(businessId, ...args); };
  const edit = <A extends unknown[], R>(run: (businessId: BusinessId, actorId: UserId, ...args: A) => Promise<R>) =>
    async (businessId: BusinessId, actor: OnboardingActor, ...args: A): Promise<R> => run(businessId, await guard(businessId, actor, "edit_finance"), ...args);

  return {
    unpaid: read((businessId, yearId: string) => yearEndUnpaid(deps, businessId, yearId)),
    stock: read((businessId, yearId: string) => stockPosition(deps, businessId, yearId)),
    taxBridge: read((businessId, yearId: string) => taxBridge(deps, businessId, yearId)),
    assetRegister: read((businessId, at: string) => assetRegister(deps, businessId, at)),
    snapshot: read((businessId, yearId: string) => yearSnapshot(deps, businessId, yearId)),
    openingPosition: read((businessId, yearId: string) => openingPositionFor(deps, businessId, yearId)),
    savedOpening: read((businessId, yearId: string) => savedOpeningPosition(deps, businessId, yearId)),
    apportionments: read((businessId, yearId: string) => proposeYearApportionments(deps, businessId, yearId)),
    checks: read(async (businessId, yearId: string) => {
      const year = await deps.money.findYear(yearId, businessId);
      if (!year) throw new YearEndError("YEAR_NOT_FOUND");
      return Promise.all((await deps.closeChecks()).map(async (check) => ({ key: check.key, ...(await check.run(businessId, { from: year.startDate, to: year.endDate })) })));
    }),

    enterClosingStock: edit((businessId, actorId, yearId: string, closingPence: number) => enterClosingStock(deps, businessId, yearId, closingPence, actorId)),
    recordOwnUseOfGoods: edit((businessId, actorId, yearId: string, marketValuePence: number) => recordOwnUseOfGoods(deps, businessId, yearId, marketValuePence, actorId)),
    createAsset: edit((businessId, _actorId, input: NewAsset) => createAsset(deps, businessId, input)),
    disposeAsset: edit((businessId, _actorId, assetId: string, disposal: { date: string; proceedsPence: number }) => disposeAsset(deps, businessId, assetId, disposal)),
    postDepreciation: edit((businessId, _actorId, yearId: string) => postDepreciation(deps, businessId, yearId)),
    runCapitalAllowances: edit((businessId, _actorId, yearId: string) => runCapitalAllowances(deps, businessId, yearId)),
    confirmAssetsReviewed: edit((businessId, actorId, yearId: string, note?: string) => confirmAssetsReviewed(deps, businessId, yearId, actorId, note)),
    // The owner's one confirmation of what is owed and owed to them also closes the purchases check of the same year.
    confirmUnpaidLists: edit(async (businessId, actorId, yearId: string, note?: string) => {
      const confirmed = await confirmUnpaidLists(deps, businessId, yearId, actorId, note);
      const year = await deps.money.findYear(yearId, businessId);
      if (year) await confirmUnpaidSuppliers(deps.tenancy, businessId, { from: year.startDate, to: year.endDate }, actorId);
      return confirmed;
    }),
    applyPrivateUse: edit((businessId, actorId, yearId: string, input: Parameters<typeof applyPrivateUse>[3]) => applyPrivateUse(deps, businessId, yearId, input, actorId)),
    setCoverage: edit((businessId, actorId, yearId: string, input: Parameters<typeof setCoverage>[3]) => setCoverage(deps, businessId, yearId, input, actorId)),
    confirmApportionment: edit((businessId, actorId, yearId: string, key: string) => confirmApportionment(deps, businessId, yearId, key, actorId)),
    postOpeningPosition: edit((businessId, actorId, yearId: string, input: OpeningPositionInput) => postOpeningPosition(deps, businessId, yearId, input, actorId)),
    answerEntertaining: edit(async (businessId, actorId, yearId: string, allowable: boolean) => {
      if (typeof allowable !== "boolean") throw new YearEndError("INVALID_INPUT", "Answer yes or no.");
      await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: "entertaining", answer: { allowable }, answeredBy: actorId });
    }),

    approve: async (businessId: BusinessId, actor: OnboardingActor, yearId: string, input: { notes?: Record<string, string> } = {}) =>
      approveYear(deps, businessId, yearId, await guard(businessId, actor, "approve_filing"), input),
    reopen: async (businessId: BusinessId, actor: OnboardingActor, yearId: string, reason: string) =>
      reopenYear(deps, businessId, yearId, reason, await guard(businessId, actor, "unlock_period")),
  };
}

export type YearEndService = ReturnType<typeof createYearEndService>;
