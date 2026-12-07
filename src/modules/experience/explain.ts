import type { SupportedLocale } from "../../i18n/config";
import { ruleAt, type Rule } from "../rules";
import { EXPERIENCE_ERROR_CODES, ExperienceError } from "./errors";
import { t } from "./text";

export type FigureArea = "gst" | "yearend" | "payroll";

interface FigureSpec {
  key: string;
  area: FigureArea;
  /** The rule rows the figure follows; the first one gives the page linked as the source and the `{rate}` in the sentence. */
  rules: readonly string[];
}

const GST_RETURN = "gst.return_due";
const GST_RATE = "gst.standard_rate";
const SELF_EMPLOYED = "tax.self_employed_payment_dates";
const ALLOWANCES = "tax.capital_allowance_rate";

/**
 * EXP-3: every computed figure on the GST, year-end and payroll screens. The three screens link here with the
 * key beside the figure; the test pins this list against what each screen shows.
 */
export const FIGURES: readonly FigureSpec[] = [
  { key: "gst.box.1", area: "gst", rules: [GST_RETURN] },
  { key: "gst.box.2", area: "gst", rules: [GST_RETURN] },
  { key: "gst.box.3", area: "gst", rules: [GST_RETURN] },
  { key: "gst.box.4", area: "gst", rules: [GST_RETURN] },
  { key: "gst.box.5", area: "gst", rules: [GST_RETURN] },
  { key: "gst.box.6", area: "gst", rules: [GST_RATE, GST_RETURN] },
  { key: "gst.box.7", area: "gst", rules: [GST_RATE, GST_RETURN] },
  { key: "gst.box.8", area: "gst", rules: [GST_RETURN] },
  { key: "gst.settlement", area: "gst", rules: [GST_RETURN] },
  { key: "yearend.profit", area: "yearend", rules: [SELF_EMPLOYED] },
  { key: "yearend.add_back", area: "yearend", rules: [SELF_EMPLOYED] },
  { key: "yearend.allowances", area: "yearend", rules: [ALLOWANCES] },
  { key: "yearend.losses", area: "yearend", rules: [SELF_EMPLOYED] },
  { key: "yearend.taxable", area: "yearend", rules: [SELF_EMPLOYED] },
  { key: "yearend.stock_closing", area: "yearend", rules: [SELF_EMPLOYED] },
  { key: "yearend.cost_of_goods_sold", area: "yearend", rules: [SELF_EMPLOYED] },
  { key: "yearend.asset_book_value", area: "yearend", rules: [ALLOWANCES] },
  { key: "yearend.unpaid_owed", area: "yearend", rules: [SELF_EMPLOYED] },
  { key: "yearend.unpaid_owed_to_you", area: "yearend", rules: [SELF_EMPLOYED] },
  { key: "payroll.gross", area: "payroll", rules: ["employer.return_due_days"] },
  { key: "payroll.tax", area: "payroll", rules: ["employer.default_itis_rate"] },
  { key: "payroll.contributions", area: "payroll", rules: ["contributions.class1_primary_rate", "contributions.standard_limit_monthly"] },
  { key: "payroll.employer", area: "payroll", rules: ["contributions.class1_secondary_rate", "contributions.standard_limit_monthly"] },
  { key: "payroll.net", area: "payroll", rules: ["contributions.class1_primary_rate", "employer.default_itis_rate"] },
];

export const FIGURE_KEYS: readonly string[] = FIGURES.map((figure) => figure.key);

export interface ExplainedRule {
  name: string;
  value: string;
  validFrom: string;
  sourceUrl: string;
  readOn: string;
}

export interface Explanation {
  key: string;
  area: FigureArea;
  /** One sentence, in the owner's language. */
  sentence: string;
  /** The official page the first rule row comes from. */
  sourceUrl: string;
  rules: ExplainedRule[];
}

const asRule = (rule: Rule, name: string): ExplainedRule => ({ name, value: rule.value, validFrom: rule.validFrom, sourceUrl: rule.sourceUrl, readOn: rule.readOn });

/** A ratio such as "5/100" as "5", for a sentence; any other value is shown as it is. */
function ratePhrase(value: string): string {
  const match = /^(\d+)\/(\d+)$/.exec(value);
  return match ? `${Math.round((Number(match[1]) * 1000) / Number(match[2])) / 10}%` : value;
}

/** The sentence and the rule rows behind one figure, read from the register at `date`, never from a constant. */
export async function explain(figureKey: string, date: string, locale: SupportedLocale): Promise<Explanation> {
  const spec = FIGURES.find((figure) => figure.key === figureKey);
  if (!spec) throw new ExperienceError(EXPERIENCE_ERROR_CODES.FIGURE_NOT_FOUND);
  const rules = await Promise.all(spec.rules.map(async (name) => asRule(await ruleAt(name, date), name)));
  return {
    key: spec.key,
    area: spec.area,
    sentence: t(locale, `explain.figures.${spec.key.replace(/\./g, "_")}`, { rate: ratePhrase(rules[0].value) }),
    sourceUrl: rules[0].sourceUrl,
    rules,
  };
}
