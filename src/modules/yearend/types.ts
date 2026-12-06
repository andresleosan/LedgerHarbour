import type { BusinessId, UserId } from "../tenancy/types";

/** Amounts are integer pence; dates are ISO calendar dates. */

export interface Asset {
  id: string;
  businessId: BusinessId;
  description: string;
  acquiredOn: string;
  costPence: number;
  /** `general`, or the key of a separate pool. Cars and partly private assets are pooled on their own at run time. */
  poolKey: string;
  isCar: boolean;
  /** 0 to 100. */
  privateUsePercent: number;
  /** Book depreciation, percent a year on cost; null means none. */
  depreciationRatePercent: number | null;
  sourceInvoiceId: string | null;
  disposedOn: string | null;
  disposalProceedsPence: number | null;
}

export const ASSET_EVENT_TYPES = ["acquired", "depreciation", "disposal", "adjustment"] as const;
export type AssetEventType = (typeof ASSET_EVENT_TYPES)[number];

export interface AssetEvent {
  id: string;
  businessId: BusinessId;
  assetId: string;
  eventType: AssetEventType;
  eventDate: string;
  amountPence: number;
  journalEntryId: string | null;
  note: string | null;
}

export interface AllowancePool {
  id: string;
  businessId: BusinessId;
  financialYearId: string;
  poolKey: string;
  label: string;
  broughtForwardPence: number;
  additionsPence: number;
  disposalProceedsPence: number;
  allowanceClaimedPence: number;
  balancingChargePence: number;
  carriedForwardPence: number;
}

export interface YearEndAnswer {
  id: string;
  businessId: BusinessId;
  financialYearId: string;
  questionKey: string;
  answer: unknown;
  note: string | null;
  sha256: string | null;
  answeredBy: UserId | null;
  answeredAt: string;
  invalidatedAt: string | null;
}

export type YearEndErrorCode =
  | "YEAR_NOT_FOUND"
  | "YEAR_LOCKED"
  | "YEAR_NOT_APPROVED"
  | "CHECKS_OPEN"
  | "INVALID_INPUT"
  | "REASON_REQUIRED"
  | "NOT_FOUND";

export class YearEndError extends Error {
  readonly name = "YearEndError";
  constructor(readonly code: YearEndErrorCode, message: string = code, readonly detail?: unknown) {
    super(message);
  }
}

/** The official pages the figures follow; the tax bridge names one on every line. */
export const GUIDANCE = {
  selfEmploymentForm: "https://www.gov.je/TaxesMoney/IncomeTax/Individuals/YourTaxReturn/HelpGuides/Pages/SelfEmploymentTaxFormHelp.aspx",
  capitalAllowances: "https://www.gov.je/TaxesMoney/IncomeTax/BusinessesSelfEmployed/CapitalAllowances/Pages/CapitalAllowancesGuide.aspx",
} as const;
