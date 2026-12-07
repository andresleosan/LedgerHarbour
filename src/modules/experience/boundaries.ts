import type { SupportedLocale } from "../../i18n/config";
import { ruleAt } from "../rules";
import type { BusinessId } from "../tenancy/types";
import { t } from "./text";

export const STOP_TOPICS = ["pay_and_dividends", "taxable_item"] as const;
export type StopTopic = (typeof STOP_TOPICS)[number];

/** The register row whose official page the owner is sent to for each topic. */
const GUIDANCE_RULE: Record<StopTopic, string> = {
  pay_and_dividends: "tax.company_standard_rate",
  taxable_item: "tax.self_employed_payment_dates",
};

/** Words that mark a question as one the app must not answer. A person asking may use many others: this is a net, not a judge. */
const PATTERNS: ReadonlyArray<[StopTopic, RegExp]> = [
  ["pay_and_dividends", /dividend|salary|pay myself|pay and|how (much )?(should|do) i (pay|take)|structure/i],
  ["taxable_item", /taxable|deductible|deduct|allowable|tax relief|claim (it|this) (as|against)/i],
];

export function classifyQuestion(text: string): StopTopic | null {
  return PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

export interface Stop {
  topic: StopTopic;
  title: string;
  body: string;
  /** The official page. */
  guidanceUrl: string;
  /** The handoff archive for the year that holds today, or the filings screen when there is no such year. */
  handoffHref: string;
}

/** EXP-6: what the app says instead of an answer. It never names a course of action. */
export async function whereTheAppStops(businessId: BusinessId, topic: StopTopic, date: string, locale: SupportedLocale, handoffYearId: string | null = null): Promise<Stop> {
  return {
    topic,
    title: t(locale, `stops.topics.${topic}.title`),
    body: t(locale, `stops.topics.${topic}.body`),
    guidanceUrl: (await ruleAt(GUIDANCE_RULE[topic], date)).sourceUrl,
    // The filings area builds the archive; this is its route, by address only.
    handoffHref: handoffYearId ? `/api/businesses/${businessId}/filings/handoff?yearId=${encodeURIComponent(handoffYearId)}` : `/business/${businessId}/filings`,
  };
}
