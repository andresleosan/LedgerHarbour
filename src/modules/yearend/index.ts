import type { BusinessId } from "../tenancy/types";
import { assetRegister as assetRegisterWith } from "./assets";
import { yearSnapshot as yearSnapshotWith } from "./close";
import { runtimeYearEndDeps } from "./runtime";
import { taxBridge as taxBridgeWith } from "./tax-bridge";

export { createAsset, disposeAsset, postDepreciation } from "./assets";
export { approveYear, openingPositionFor, reopenYear } from "./close";
export { createYearEndCloseChecks } from "./close-checks";
export { postOpeningPosition } from "./opening-position";
export { createYearEndService } from "./service";
export { enterClosingStock, stockPosition } from "./stock";
export { runCapitalAllowances } from "./tax-bridge";
export type { TaxBridge } from "./tax-bridge";
export type { AssetRegisterRow } from "./assets";
export type { StoredSnapshot, YearSnapshot } from "./close";
export { unpaidAt, yearEndUnpaid } from "./unpaid";
export { YearEndError } from "./types";

/** Accounting profit to taxable profit for a financial year (YE-7), over the runtime persistence. */
export const taxBridge = (businessId: BusinessId, yearId: string) => taxBridgeWith(runtimeYearEndDeps(), businessId, yearId);
/** The fixed asset register at a date (YE-4). */
export const assetRegister = (businessId: BusinessId, at: string) => assetRegisterWith(runtimeYearEndDeps(), businessId, at);
/** The frozen snapshot of an approved year with its hash, or null before approval (YE-9). */
export const yearSnapshot = (businessId: BusinessId, yearId: string) => yearSnapshotWith(runtimeYearEndDeps(), businessId, yearId);
