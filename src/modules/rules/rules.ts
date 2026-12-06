import { parsePounds } from "../accounting/money";
import { RULES_SEED } from "./rules-seed";

export interface Rule {
  name: string;
  value: string;
  validFrom: string;
  /** False when "current" in the source: the real start date of the row is not known. */
  startVerified: boolean;
  sourceUrl: string;
  readOn: string;
}

export class RuleMissingError extends Error {
  readonly name = "RuleMissingError";
  constructor(readonly ruleName: string, readonly date: string) {
    super(`No rule row for ${ruleName} on ${date}`);
  }
}

/** Where rule rows come from. The default is the seed in code; a database-backed source may replace it. */
export interface RuleSource {
  rows(name: string): Promise<readonly Rule[]> | readonly Rule[];
}

const seedSource: RuleSource = { rows: (name) => RULES_SEED.filter((rule) => rule.name === name) };
let activeSource: RuleSource = seedSource;

/** Replaces the rule source (tests, or a database-backed register); `null` restores the seed. */
export function setRuleSource(source: RuleSource | null): void {
  activeSource = source ?? seedSource;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The latest row of `name` whose `validFrom` is on or before `date`. */
export async function ruleAt(name: string, date: string): Promise<Rule> {
  if (!ISO_DATE.test(date)) throw new RangeError("Rule date must be an ISO date.");
  let found: Rule | null = null;
  for (const row of await activeSource.rows(name)) {
    if (row.validFrom <= date && (found === null || row.validFrom > found.validFrom)) found = row;
  }
  if (!found) throw new RuleMissingError(name, date);
  return found;
}

/** A pounds value such as "6062.00", as integer pence. */
export async function penceRuleAt(name: string, date: string): Promise<number> {
  return parsePounds((await ruleAt(name, date)).value);
}

/** A ratio such as "5/100" or "5/105". */
export async function rateRuleAt(name: string, date: string): Promise<{ numerator: number; denominator: number }> {
  const rule = await ruleAt(name, date);
  const match = /^(\d+)\/(\d+)$/.exec(rule.value);
  if (!match || Number(match[2]) === 0) throw new RangeError(`Rule ${name} is not a ratio.`);
  return { numerator: Number(match[1]), denominator: Number(match[2]) };
}
