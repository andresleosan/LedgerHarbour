import { CONTROL } from "../ledger/standard-chart";
import type { BusinessId } from "../tenancy/types";
import { assertIsoDate, dayBefore } from "./dates";
import { defaultReportDeps, loadIndex, type ReportDeps } from "./ledger-read";
import { ReportError, type DateRange, type Figure } from "./types";

export interface GstAccount {
  range: DateRange;
  /** Owed to the tax office when positive, to be claimed back when negative. */
  opening: Figure;
  /** GST on sales, less credit notes. */
  charged: Figure;
  /** GST on purchases that is claimed back. */
  reclaimed: Figure;
  /** Paid to the tax office, less refunds received. */
  paid: Figure;
  /** Corrections and anything else posted to the GST account. */
  adjustments: Figure;
  /** opening + charged - reclaimed - paid + adjustments. */
  owed: Figure;
}

/** The GST account for a period (REP-5): charged, reclaimed, paid and what is owed at the end. */
export async function gstAccount(businessId: BusinessId, range: DateRange, deps: ReportDeps = defaultReportDeps()): Promise<GstAccount> {
  assertIsoDate(range.from, "from");
  assertIsoDate(range.to, "to");
  if (range.from > range.to) throw new ReportError("INVALID_REQUEST", "from must not be after to.");
  const index = await loadIndex(businessId, deps, { to: range.to });
  const accounts = [CONTROL.gst];
  const window = { from: range.from, to: range.to };
  return {
    range,
    opening: index.figure({ accounts, to: dayBefore(range.from), sign: -1 }),
    charged: index.figure({ accounts, ...window, sign: -1, gstCategory: "charged" }),
    reclaimed: index.figure({ accounts, ...window, sign: 1, gstCategory: "reclaimed" }),
    paid: index.figure({ accounts, ...window, sign: 1, gstCategory: "paid" }),
    adjustments: index.figure({ accounts, ...window, sign: -1, gstCategory: "adjusted" }),
    owed: index.figure({ accounts, to: range.to, sign: -1 }),
  };
}
