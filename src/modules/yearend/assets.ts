import { randomUUID } from "node:crypto";

import type { BusinessId, UserId } from "../tenancy/types";
import { CONTROL, SYSTEM } from "../ledger/standard-chart";
import { scalePence, percentToBasisPoints } from "./arithmetic";
import { isIsoDate, monthsInclusive } from "./dates";
import { assertYearOpen, loadYear, type YearEndDeps } from "./deps";
import { YearEndError, type Asset, type AssetEvent } from "./types";

export interface NewAsset {
  id?: string;
  description: string;
  acquiredOn: string;
  costPence: number;
  poolKey?: string;
  isCar?: boolean;
  privateUsePercent?: number;
  /** Book depreciation, percent a year on cost. */
  depreciationRatePercent?: number | null;
  sourceInvoiceId?: string | null;
}

export interface AssetRegisterRow {
  asset: Asset;
  accumulatedDepreciationPence: number;
  bookValuePence: number;
}

function validate(input: NewAsset): void {
  const bad = (message: string) => { throw new YearEndError("INVALID_INPUT", message); };
  if (typeof input.description !== "string" || !input.description.trim() || input.description.length > 200) bad("Describe the asset in up to 200 characters.");
  if (!isIsoDate(input.acquiredOn)) bad("Enter the date you got the asset.");
  if (!Number.isSafeInteger(input.costPence) || input.costPence <= 0) bad("Enter what the asset cost.");
  const priv = input.privateUsePercent ?? 0;
  if (typeof priv !== "number" || !(priv >= 0 && priv <= 100)) bad("Private use must be between 0 and 100 percent.");
  const rate = input.depreciationRatePercent ?? null;
  if (rate !== null && !(typeof rate === "number" && rate >= 0 && rate <= 100)) bad("Depreciation must be between 0 and 100 percent a year.");
}

/** YE-4. Enters an asset in the register; the owner supplies the depreciation rate from the offered defaults. */
export async function createAsset(deps: YearEndDeps, businessId: BusinessId, input: NewAsset): Promise<Asset> {
  validate(input);
  const existing = input.id ? await deps.repository.findAsset(businessId, input.id) : null;
  const asset = await deps.repository.saveAsset({
    id: input.id ?? randomUUID(),
    businessId,
    description: input.description.trim(),
    acquiredOn: input.acquiredOn,
    costPence: input.costPence,
    poolKey: input.poolKey?.trim() || "general",
    isCar: input.isCar ?? false,
    privateUsePercent: input.privateUsePercent ?? 0,
    depreciationRatePercent: input.depreciationRatePercent ?? null,
    sourceInvoiceId: input.sourceInvoiceId ?? null,
    disposedOn: existing?.disposedOn ?? null,
    disposalProceedsPence: existing?.disposalProceedsPence ?? null,
  });
  await saveEvent(deps, businessId, asset.id, "acquired", asset.acquiredOn, asset.costPence, null, null);
  return asset;
}

/** Disposals record the date and the proceeds; the allowance side is worked out when allowances run. */
export async function disposeAsset(deps: YearEndDeps, businessId: BusinessId, assetId: string, disposal: { date: string; proceedsPence: number }): Promise<Asset> {
  const asset = await deps.repository.findAsset(businessId, assetId);
  if (!asset) throw new YearEndError("NOT_FOUND", "That asset is not in the register.");
  if (!isIsoDate(disposal.date) || disposal.date < asset.acquiredOn) throw new YearEndError("INVALID_INPUT", "Enter a date on or after the day you got the asset.");
  if (!Number.isSafeInteger(disposal.proceedsPence) || disposal.proceedsPence < 0) throw new YearEndError("INVALID_INPUT", "Enter what you received for the asset, or zero.");
  const saved = await deps.repository.saveAsset({ ...asset, disposedOn: disposal.date, disposalProceedsPence: disposal.proceedsPence });
  await saveEvent(deps, businessId, assetId, "disposal", disposal.date, disposal.proceedsPence, null, null);
  return saved;
}

async function saveEvent(deps: YearEndDeps, businessId: BusinessId, assetId: string, eventType: AssetEvent["eventType"], eventDate: string, amountPence: number, journalEntryId: string | null, note: string | null): Promise<void> {
  const existing = (await deps.repository.listAssetEvents(businessId, assetId)).find((event) => event.eventType === eventType && (eventType !== "depreciation" ? true : event.eventDate === eventDate));
  await deps.repository.saveAssetEvent({ id: existing?.id ?? randomUUID(), businessId, assetId, eventType, eventDate, amountPence, journalEntryId, note });
}

/** The register at a date: assets acquired by then and not disposed of by then, with book depreciation to date. */
export async function assetRegister(deps: YearEndDeps, businessId: BusinessId, at: string): Promise<AssetRegisterRow[]> {
  const [assets, events] = await Promise.all([deps.repository.listAssets(businessId), deps.repository.listAssetEvents(businessId)]);
  return assets
    .filter((asset) => asset.acquiredOn <= at && (asset.disposedOn === null || asset.disposedOn > at))
    .map((asset) => {
      const accumulated = events.filter((event) => event.assetId === asset.id && event.eventType === "depreciation" && event.eventDate <= at).reduce((sum, event) => sum + event.amountPence, 0);
      return { asset, accumulatedDepreciationPence: accumulated, bookValuePence: asset.costPence - accumulated };
    });
}

/**
 * Book depreciation for the year: straight line, the rate on cost for each month owned in the year (a part month counts as a month),
 * never beyond the cost. One ledger entry per asset, dated the last day of the year, replaced if run again.
 */
export async function postDepreciation(deps: YearEndDeps, businessId: BusinessId, yearId: string, _actorId: UserId): Promise<number> {
  const year = await loadYear(deps, businessId, yearId);
  await assertYearOpen(deps, businessId, year);
  const [assets, events] = await Promise.all([deps.repository.listAssets(businessId), deps.repository.listAssetEvents(businessId)]);
  let total = 0;
  for (const asset of assets) {
    if (asset.depreciationRatePercent === null || asset.acquiredOn > year.endDate || (asset.disposedOn !== null && asset.disposedOn < year.startDate)) continue;
    const from = asset.acquiredOn > year.startDate ? asset.acquiredOn : year.startDate;
    const to = asset.disposedOn !== null && asset.disposedOn < year.endDate ? asset.disposedOn : year.endDate;
    const months = Math.min(12, monthsInclusive(from, to));
    const before = events.filter((event) => event.assetId === asset.id && event.eventType === "depreciation" && event.eventDate < year.startDate).reduce((sum, event) => sum + event.amountPence, 0);
    const amount = Math.max(0, Math.min(scalePence(asset.costPence, percentToBasisPoints(asset.depreciationRatePercent) * months, 10_000 * 12), asset.costPence - before));
    const sourceId = `${yearId}:${asset.id}`;
    if (amount > 0) {
      const [entry] = (await deps.ledger.post({
        businessId, sourceKind: "depreciation", sourceId, date: year.endDate, narrative: `Depreciation: ${asset.description}`,
        lines: [
          { account: SYSTEM.depreciation, debitPence: amount, creditPence: 0 },
          { account: CONTROL.accumulatedDepreciation, debitPence: 0, creditPence: amount },
        ],
      })).slice(-1);
      await saveEvent(deps, businessId, asset.id, "depreciation", year.endDate, amount, entry?.id ?? null, null);
    } else {
      await deps.ledger.voidSource(businessId, "depreciation", sourceId, year.endDate);
      await saveEvent(deps, businessId, asset.id, "depreciation", year.endDate, 0, null, null);
    }
    total += amount;
  }
  return total;
}

