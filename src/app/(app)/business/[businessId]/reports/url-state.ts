export const REPORT_NAMES = ["profit-and-loss", "balance-sheet", "cash", "suppliers", "customers", "gst"] as const;
export type ReportName = (typeof REPORT_NAMES)[number];

export interface ReportState {
  report: ReportName;
  yearId: string;
  from: string;
  to: string;
  at: string;
  comparative: boolean;
  monthly: boolean;
}

/** Which controls a report has: the same rules decide what is asked of the server and what is kept in the address. */
export const usesYear = (report: ReportName) => report === "profit-and-loss" || report === "gst" || report === "cash";
export const usesRange = (report: ReportName) => report === "profit-and-loss" || report === "gst";
export const usesAt = (report: ReportName) => report === "balance-sheet" || report === "suppliers" || report === "customers";
export const usesComparative = (report: ReportName) => report === "profit-and-loss" || report === "balance-sheet";
export const usesMonthly = (report: ReportName) => report === "profit-and-loss";

const OWN_KEYS = ["report", "year", "from", "to", "at", "compare", "monthly"];

function validDate(value: string | null): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? "" : value;
}

/** Reads the report, the year, the dates and the two options from an address. Anything unknown or malformed is the default. */
export function readReportState(params: URLSearchParams, defaultAt = ""): ReportState {
  const name = params.get("report");
  return {
    report: REPORT_NAMES.find((candidate) => candidate === name) ?? "profit-and-loss",
    yearId: (params.get("year") ?? "").slice(0, 100),
    from: validDate(params.get("from")),
    to: validDate(params.get("to")),
    at: validDate(params.get("at")) || defaultAt,
    comparative: params.get("compare") === "1",
    monthly: params.get("monthly") === "1",
  };
}

/** The query string (no leading "?") for a state: `current` is kept as it is, except for the keys this page owns. */
export function writeReportState(state: ReportState, current: URLSearchParams): string {
  const params = new URLSearchParams(current.toString());
  for (const key of OWN_KEYS) params.delete(key);
  params.set("report", state.report);
  if (usesYear(state.report) && state.yearId) params.set("year", state.yearId);
  if (usesRange(state.report)) {
    if (state.from) params.set("from", state.from);
    if (state.to) params.set("to", state.to);
  }
  if (usesAt(state.report) && state.at) params.set("at", state.at);
  if (usesComparative(state.report) && state.comparative) params.set("compare", "1");
  if (usesMonthly(state.report) && state.monthly) params.set("monthly", "1");
  return params.toString();
}
