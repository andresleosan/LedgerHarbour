import { resolveLocale } from "../../i18n/locale";
import { messages, type SupportedLocale } from "../../i18n/config";
import { requireHeadingCapability, HeadingError } from "../accounting/heading-service";
import { MONEY_ERROR_CODES, MoneyError } from "../accounting/money-repository";
import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import type { ProfitGap } from "../ledger/profit-gap";
import { agedBalances } from "./aged-balances";
import { balanceSheet } from "./balance-sheet";
import { cashByMonth } from "./cash-by-month";
import { assertIsoDate } from "./dates";
import { reportToCsv, reportToPdf } from "./export";
import { gstAccount } from "./gst-account";
import { defaultReportDeps, drillDown, type DrillEntry, type ReportDeps } from "./ledger-read";
import { profitAndLoss } from "./profit-and-loss";
import { ReportError, type Drill } from "./types";
import { buildReportView, formatDate, type ReportData } from "./view";

export const REPORT_NAMES = ["profit-and-loss", "balance-sheet", "cash", "suppliers", "customers", "gst"] as const;
export type ReportName = (typeof REPORT_NAMES)[number];
export type ReportFormat = "json" | "csv" | "pdf";

export interface ReportServiceDependencies {
  tenancyRepository?: OnboardingRepository;
  reports?: ReportDeps;
  now?: () => Date;
  /** Says why the profit of a period is known to be short, or null. */
  profitGap?: (businessId: BusinessId, range: { from: string; to: string }) => Promise<ProfitGap | null>;
}

/** Everyone who may read the business's finances may read its reports; the actor is checked before any figure is read. */
export async function authorizeReportReader(businessId: BusinessId, actor: OnboardingActor, dependencies: ReportServiceDependencies = {}): Promise<UserId> {
  const tenancy = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  const actorId = await resolveOnboardingActor(tenancy, actor);
  if (typeof businessId !== "string" || !businessId.trim()) throw new MoneyError(MONEY_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  try {
    await requireHeadingCapability(businessId, actorId, tenancy, "read_finance");
  } catch (error) {
    throw error instanceof HeadingError && error.code in MONEY_ERROR_CODES ? new MoneyError(error.code as MoneyError["code"]) : error;
  }
  return actorId;
}

const flag = (params: URLSearchParams, name: string) => params.get(name) === "1" || params.get(name) === "true";

async function period(businessId: BusinessId, params: URLSearchParams, deps: ReportDeps): Promise<{ from: string; to: string }> {
  const yearId = params.get("yearId");
  if (yearId) {
    const year = await deps.year(businessId, yearId);
    if (!year) throw new ReportError("YEAR_NOT_FOUND", "That financial year does not exist.");
    return { from: year.startDate, to: year.endDate };
  }
  return { from: assertIsoDate(params.get("from"), "from"), to: assertIsoDate(params.get("to"), "to") };
}

/** Reads one report for an authorised actor. */
export async function readReport(businessId: BusinessId, actor: OnboardingActor, name: string, params: URLSearchParams, dependencies: ReportServiceDependencies = {}): Promise<ReportData> {
  await authorizeReportReader(businessId, actor, dependencies);
  return computeReport(businessId, name, params, dependencies);
}

async function computeReport(businessId: BusinessId, name: string, params: URLSearchParams, dependencies: ReportServiceDependencies): Promise<ReportData> {
  const deps = dependencies.reports ?? defaultReportDeps();
  const today = (dependencies.now ?? (() => new Date()))().toISOString().slice(0, 10);
  switch (name as ReportName) {
    case "profit-and-loss": {
      const range = await period(businessId, params, deps);
      const report = await profitAndLoss(businessId, range, { comparative: flag(params, "comparative"), monthly: flag(params, "monthly") }, deps);
      return { kind: "profitAndLoss", report, incomplete: await dependencies.profitGap?.(businessId, range) ?? null };
    }
    case "balance-sheet":
      return { kind: "balanceSheet", report: await balanceSheet(businessId, params.get("at") ? assertIsoDate(params.get("at"), "at") : today, { comparative: flag(params, "comparative") }, deps) };
    case "cash": {
      const yearId = params.get("yearId");
      if (!yearId) throw new ReportError("INVALID_REQUEST", "yearId is required.");
      return { kind: "cash", report: await cashByMonth(businessId, yearId, deps) };
    }
    case "suppliers":
    case "customers":
      return { kind: "owed", report: await agedBalances(businessId, params.get("at") ? assertIsoDate(params.get("at"), "at") : today, name as "suppliers" | "customers", deps) };
    case "gst":
      return { kind: "gst", report: await gstAccount(businessId, await period(businessId, params, deps), deps) };
    default:
      throw new ReportError("INVALID_REQUEST", "Unknown report.");
  }
}

export interface ReportDownload {
  body: Uint8Array | string;
  contentType: string;
  filename: string;
}

/** A CSV or PDF of a report; each download is recorded in the audit trail (CTL-2). */
export async function exportReport(
  businessId: BusinessId,
  actor: OnboardingActor,
  name: string,
  params: URLSearchParams,
  format: "csv" | "pdf",
  dependencies: ReportServiceDependencies = {},
): Promise<ReportDownload> {
  const actorId = await authorizeReportReader(businessId, actor, dependencies);
  const data = await computeReport(businessId, name, params, dependencies);
  const locale: SupportedLocale = resolveLocale(params.get("locale"));
  const view = buildReportView(data, locale);
  const today = (dependencies.now ?? (() => new Date()))().toISOString().slice(0, 10);
  const tenancy = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  await tenancy.transaction((transaction) => transaction.appendAuditEvent({ businessId, actorId, type: "report_exported", entityId: name, metadata: { format, locale } }));
  const filename = `${name}-${today}.${format}`;
  if (format === "csv") return { body: `﻿${reportToCsv(view)}`, contentType: "text/csv; charset=utf-8", filename };
  const generated = messages[locale].reports.pdf.generated.replace("{date}", formatDate(today, locale));
  return { body: await reportToPdf(view, generated), contentType: "application/pdf", filename };
}

const DRILL_LIMIT = 1_000;

/** The entries behind a figure, for an authorised actor. The drill comes from a client, so it is checked first. */
export async function readEntries(businessId: BusinessId, actor: OnboardingActor, rawDrill: unknown, dependencies: ReportServiceDependencies = {}): Promise<{ entries: DrillEntry[]; totalPence: number }> {
  await authorizeReportReader(businessId, actor, dependencies);
  return drillDown(businessId, parseDrill(rawDrill), dependencies.reports ?? defaultReportDeps());
}

export function parseDrill(raw: unknown): Drill {
  if (!raw || typeof raw !== "object") throw new ReportError("INVALID_REQUEST", "The figure is not valid.");
  const value = raw as Record<string, unknown>;
  const accounts = value.accounts;
  if (!Array.isArray(accounts) || accounts.length > DRILL_LIMIT || accounts.some((account) => typeof account !== "string" || account.length === 0 || account.length > 200)) throw new ReportError("INVALID_REQUEST", "The figure is not valid.");
  if (value.sign !== 1 && value.sign !== -1) throw new ReportError("INVALID_REQUEST", "The figure is not valid.");
  if (value.side !== undefined && value.side !== "debit" && value.side !== "credit") throw new ReportError("INVALID_REQUEST", "The figure is not valid.");
  if (value.gstCategory !== undefined && !["charged", "reclaimed", "paid", "adjusted"].includes(String(value.gstCategory))) throw new ReportError("INVALID_REQUEST", "The figure is not valid.");
  if (value.contactId !== undefined && value.contactId !== null && typeof value.contactId !== "string") throw new ReportError("INVALID_REQUEST", "The figure is not valid.");
  if (value.sourceKinds !== undefined && (!Array.isArray(value.sourceKinds) || value.sourceKinds.some((kind) => typeof kind !== "string"))) throw new ReportError("INVALID_REQUEST", "The figure is not valid.");
  return {
    accounts: accounts as string[],
    from: value.from === undefined ? undefined : assertIsoDate(value.from, "from"),
    to: assertIsoDate(value.to, "to"),
    sign: value.sign,
    side: value.side as Drill["side"],
    ...(value.opening === true ? { opening: true as const } : {}),
    gstCategory: value.gstCategory as Drill["gstCategory"],
    sourceKinds: value.sourceKinds as Drill["sourceKinds"],
    contactId: value.contactId as Drill["contactId"],
  };
}

