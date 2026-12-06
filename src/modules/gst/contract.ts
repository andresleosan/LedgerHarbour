import { rateRuleAt } from "../rules/rules";
import type { ProfileAt } from "../profile/contract";

export type GstTreatment =
  | "standard"
  | "zero_rated"
  | "exempt"
  | "outside_scope"
  | "import_goods"
  | "reverse_charge_services"
  | "ise_supply"
  | "unregistered_supplier";

export interface GstSplit {
  netPence: number;
  gstPence: number;
}

/** Integer division of a signed numerator, rounding half away from zero. */
function roundedShare(valuePence: number, numerator: number, denominator: number): number {
  const sign = valuePence < 0 ? -1 : 1;
  const scaled = Math.abs(valuePence) * numerator;
  return sign * Math.floor((scaled * 2 + denominator) / (denominator * 2));
}

/**
 * Splits a gross amount into net and GST. Not registered at `date`: no GST (GST-11).
 * Registered and standard-rated: the document's own GST when given, otherwise gross
 * times rate over one plus rate, from the rule register. Every other treatment carries no GST.
 */
export async function splitGst(input: {
  profile: ProfileAt;
  date: string;
  treatment: GstTreatment;
  grossPence: number;
  documentGstPence?: number;
}): Promise<GstSplit> {
  const { profile, date, treatment, grossPence, documentGstPence } = input;
  if (!Number.isSafeInteger(grossPence)) throw new RangeError("Gross must be integer pence.");
  if (!profile.gst.registered || treatment !== "standard") return { netPence: grossPence, gstPence: 0 };
  if (documentGstPence !== undefined) {
    if (!Number.isSafeInteger(documentGstPence)) throw new RangeError("Document GST must be integer pence.");
    return { netPence: grossPence - documentGstPence, gstPence: documentGstPence };
  }
  const rate = await rateRuleAt("gst.standard_rate", date);
  const gstPence = roundedShare(grossPence, rate.numerator, rate.denominator + rate.numerator);
  return { netPence: grossPence - gstPence, gstPence };
}
