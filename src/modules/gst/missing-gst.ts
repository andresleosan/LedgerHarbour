import type { JournalLineInput } from "../ledger/contract";
import { liveEntries } from "../ledger/live-entries";
import { CONTROL } from "../ledger/standard-chart";
import { rateRuleAt } from "../rules/rules";
import type { BusinessId } from "../tenancy/types";
import { resolveGstDependencies, type GstDependencies } from "./deps";
import type { GstPeriod } from "./periods";
import { roundedShare } from "./return";

/** Something entered as if there were no GST, dated when the business was registered already. */
export interface EntryWithoutGst {
  entryId: string;
  date: string;
  side: "sale" | "purchase";
  name: string;
}

const KINDS: ReadonlySet<string> = new Set(["sales_invoice", "takings", "purchase_invoice", "movement"]);
const DAY = 86_400_000;

/**
 * What was entered before the owner said the business was registered, dated from the registration on: the sales owe a GST that
 * no return has, and the purchases one nobody claims. What was entered afterwards without GST has none on purpose. Only a
 * registration answered after it began can have any, so for every other business this reads two facts and nothing else.
 */
export async function entriesWithoutGst(businessId: BusinessId, overrides: Partial<GstDependencies> = {}, range?: GstPeriod): Promise<EntryWithoutGst[]> {
  const deps = await resolveGstDependencies(overrides, ["ledger", "profiles", "facts", "chart"]);
  const late = (await deps.facts.listFacts(businessId)).filter((fact) => fact.key === "gst_registered" && fact.value === "true" && fact.createdAt.slice(0, 10) > fact.effectiveFrom);
  const found: EntryWithoutGst[] = [];
  if (late.length === 0) return found;
  const accounts = new Map((await deps.chart.listAccounts(businessId)).map((account) => [account.key, account]));
  const seen = new Set<string>();
  for (const { effectiveFrom, createdAt } of late) {
    const answered = new Date(Date.parse(createdAt) + DAY).toISOString().slice(0, 10);
    const from = range && range.from > effectiveFrom ? range.from : effectiveFrom;
    const to = range && range.to < answered ? range.to : answered;
    if (from > to) continue;
    const rate = await rateRuleAt("gst.standard_rate", to);
    for (const entry of liveEntries(await deps.ledger.listEntries(businessId, { from, to }))) {
      if (seen.has(entry.id) || entry.createdAt > createdAt || !KINDS.has(entry.sourceKind) || entry.lines.some((line) => line.account === CONTROL.gst)) continue;
      const sideOf = (line: JournalLineInput): EntryWithoutGst["side"] | null => {
        const account = accounts.get(line.account);
        if (roundedShare(line.debitPence + line.creditPence, rate.numerator, rate.denominator) === 0) return null;
        // An invoice says its treatment; anything else entered then says none, and the account's own usual one decides.
        if (line.gstTreatment !== undefined ? line.gstTreatment !== "standard" || line.gstSide !== "sale" : account?.defaultGstTreatment !== "standard") return null;
        return account?.type === "income" ? "sale" : account?.type === "expense" || account?.type === "cost_of_sales" ? "purchase" : null;
      };
      const side = entry.lines.map(sideOf).find((value) => value !== null);
      if (!side || !(await deps.profiles.profileAt(businessId, entry.date)).gst.registered) continue;
      seen.add(entry.id);
      found.push({ entryId: entry.id, date: entry.date, side, name: entry.narrative });
    }
  }
  return found.sort((left, right) => left.date.localeCompare(right.date));
}
