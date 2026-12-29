export interface CloseCheck { key: string; status: string; fix?: string }

/** The checks one errand settles: they are one line of the page, under the first of them. Written here on purpose, not read from the page's code. */
const TOGETHER = [
  ["unpaid_suppliers_confirmed", "unpaid_customers_confirmed", "unpaid_lists_confirmed"],
  ["suspense_nil", "tray_empty"],
  ["bank_covered", "bank_reconciled", "loans_split"],
];

/** The lines the year-end page must have for these checks: one for each thing left to do, and one for each check that is settled. */
export function expectedLines(checks: readonly CloseCheck[]): { left: string[]; all: string[] } {
  const left: string[] = [];
  const seen = new Set<string[]>();
  for (const check of checks) {
    if (check.status !== "open") continue;
    const group = check.fix ? undefined : TOGETHER.find((keys) => keys.includes(check.key));
    if (group && seen.has(group)) continue;
    if (group) seen.add(group);
    left.push(check.fix ?? check.key);
  }
  return { left, all: [...left, ...checks.filter((check) => check.status !== "open").map((check) => check.key)].sort() };
}
