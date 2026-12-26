import type { PdfBlock } from "../pdf/render";
import type { Rule } from "../rules";

/** One pack per kind of filing (FIL). Kept in step with the `filing_packs_kind_check` constraint of migration 0021. */
export const PACK_KINDS = [
  "gst_return", "self_employment", "sole_trader_payments", "company_accounts", "corporate_return", "employer_return",
  "benefits_in_kind", "manpower_return", "annual_confirmation", "distributions", "partnership",
] as const;
export type PackKind = (typeof PACK_KINDS)[number];

export function isPackKind(value: unknown): value is PackKind {
  return typeof value === "string" && (PACK_KINDS as readonly string[]).includes(value);
}

export const PACK_STATUSES = ["draft", "approved", "invalid"] as const;
export type PackStatus = (typeof PACK_STATUSES)[number];

/**
 * One line of a pack, in the order of the official form. `pence` and `pounds` hold integers (whole pounds for a form that
 * asks for them), `text` holds words and dates. The same flat shape for every kind lets two versions be compared field by field.
 */
export interface PackFigure {
  key: string;
  label: string;
  kind: "pence" | "pounds" | "text" | "number";
  value: number | string | null;
}

/** Why a sheet is not ready: in the sheet's own English, and in Spanish for the screen. */
export interface PackBlocker {
  en: string;
  es: string;
}

/** What a pack kind produces. The framework renders, hashes, versions, stores and approves; a kind only decides content. */
export interface BuiltPack {
  title: string;
  figures: PackFigure[];
  blocks: PdfBlock[];
  csvRows: string[][];
  ruleRows: Rule[];
  /** Journal entry ids, document ids and other records the figures rest on. */
  evidenceIds: string[];
  officialUrl: string | null;
  payByDate: string | null;
  payPence: number | null;
  /** The financial year the figures belong to, when the pack is built from a year; reopening it invalidates the pack. */
  financialYearId: string | null;
  /** Things the owner should know before relying on the pack. */
  warnings: string[];
  /** Things that stop approval until they are put right (GST-5: an uncoded line, a bank account not reconciled). */
  blockers: PackBlocker[];
  /**
   * Whether the sheet prints a TIN, Social Security number or similar: `shown` in full (the pack then needs the identifier
   * capability to download), `masked` when the person who built it may not read them, `none` when it prints none.
   */
  identifiers: "none" | "masked" | "shown";
}

export interface StoredPack {
  id: string;
  businessId: string;
  kind: PackKind;
  periodKey: string;
  version: number;
  previousPackId: string | null;
  obligationPeriodId: string | null;
  financialYearId: string | null;
  status: PackStatus;
  figures: PackFigure[];
  pdf: Uint8Array | null;
  csv: string | null;
  sha256: string;
  ruleRows: Rule[];
  evidenceIds: string[];
  officialUrl: string | null;
  payByDate: string | null;
  payPence: number | null;
  builtBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  invalidatedAt: string | null;
  invalidReason: string | null;
  createdAt: string;
}

export interface FigureChange {
  key: string;
  label: string;
  before: PackFigure["value"] | undefined;
  after: PackFigure["value"] | undefined;
}

export const FILING_ERROR_CODES = {
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  INSUFFICIENT_CAPABILITY: "INSUFFICIENT_CAPABILITY",
  INACTIVE_BUSINESS: "INACTIVE_BUSINESS",
  INVALID_REQUEST: "INVALID_REQUEST",
  NOT_FOUND: "NOT_FOUND",
  /** The pack is not in the state the step needs (for example filing a pack that is not approved). */
  INVALID_STATE: "INVALID_STATE",
  /** The pack kind has no obligation to move (distributions, partnership). */
  NO_OBLIGATION: "NO_OBLIGATION",
  /** Something the pack needs from the owner is missing (for example a signing director). */
  INPUT_MISSING: "INPUT_MISSING",
  /** The stored pack no longer matches its hash. */
  HASH_MISMATCH: "HASH_MISMATCH",
  /** The pack has open blockers; `detail.blockers` lists them. */
  NOT_READY: "NOT_READY",
  /** The kind has no builder yet. */
  KIND_NOT_BUILT: "KIND_NOT_BUILT",
  /** Approving needs the pack built with identifiers in full, so build it again as the owner. */
  IDENTIFIERS_MASKED: "IDENTIFIERS_MASKED",
} as const;
export type FilingErrorCode = (typeof FILING_ERROR_CODES)[keyof typeof FILING_ERROR_CODES];

export class FilingError extends Error {
  readonly name = "FilingError";
  /** `detail` never holds an identifier. */
  constructor(readonly code: FilingErrorCode, readonly detail?: Record<string, unknown>) {
    super(code);
  }
}
