import { messages, type SupportedLocale } from "@/i18n/config";
import { incompleteText } from "@/modules/experience/ui/incomplete-text";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import type { CheckFix } from "@/modules/registry/contract";
import { humanLabel, labelFrom } from "@/ui/labels/human-label";

/**
 * Where an open check is fixed. `anchor` means the target is a section of this page ("#stock"); the others are
 * paths under the business that go through `hrefFor`. The keys are those of `registry.closeChecks`, and the `fix` a check can answer instead.
 */
export const CHECK_FIX: Record<string, { href: string; anchor: boolean }> = {
  suspense_nil: { href: "/movements/review", anchor: false },
  link_headings: { href: "/settings/chart", anchor: false },
  ledger_in_step: { href: "/ledger", anchor: false },
  bank_covered: { href: "/bank", anchor: false },
  bank_reconciled: { href: "/bank", anchor: false },
  mark_reviewed: { href: "/bank", anchor: false },
  add_balances: { href: "/bank", anchor: false },
  tray_empty: { href: "/movements/review", anchor: false },
  loans_split: { href: "/bank", anchor: false },
  unpaid_suppliers_confirmed: { href: "#unpaid", anchor: true },
  unpaid_customers_confirmed: { href: "#unpaid", anchor: true },
  unpaid_lists_confirmed: { href: "#unpaid", anchor: true },
  gst_periods_filed: { href: "/filings", anchor: false },
  payroll_tied: { href: "/payroll", anchor: false },
  stock_entered: { href: "#stock", anchor: true },
  assets_reviewed: { href: "#assets", anchor: true },
};

/** The words for a check: the page's own text first, then the shared label, never the key. */
export function checkName(key: string, locale: SupportedLocale): string {
  return labelFrom(messages[locale].yearend.checks.names, key, humanLabel("closeCheck", key, locale));
}

/** What the owner has to do for an open check, or null for a check this page does not know. */
export function checkTodo(key: string, locale: SupportedLocale): string | null {
  const todo = messages[locale].yearend.checks.todo as Record<string, string>;
  return labelFrom(todo, key, "") || null;
}

/** The label of the button that fixes a check, or null. */
export function checkFixLabel(key: string, locale: SupportedLocale): string | null {
  const fix = messages[locale].yearend.checks.fix as Record<string, string>;
  return labelFrom(fix, key, "") || null;
}

/** Checks settled together: one confirmation closes the three unpaid lists, sorting the lines closes both checks on money with no category, and the statements are one page. */
const BANK = ["bank_covered", "bank_reconciled", "loans_split"] as const;
const TOGETHER: readonly (readonly string[])[] = [["unpaid_suppliers_confirmed", "unpaid_customers_confirmed", "unpaid_lists_confirmed"], ["suspense_nil", "tray_empty"], BANK];

/** The open checks as things to do: those settled together are one step, under the first of them. A check with a fix of its own stands alone. */
export function openSteps<C extends { key: string; status: string; fix?: string }>(checks: readonly C[]): Array<{ key: string; checks: C[] }> {
  const steps: Array<{ key: string; checks: C[] }> = [];
  for (const check of checks) {
    if (check.status !== "open") continue;
    const group = check.fix ? undefined : TOGETHER.find((keys) => keys.includes(check.key));
    const same = group && steps.find((step) => group.includes(step.key));
    if (same) same.checks.push(check);
    else steps.push({ key: check.fix ?? check.key, checks: [check] });
  }
  return steps;
}

/** Money missing from the figures is told as on Home and in the reports. */
const isGap = (key: string): key is CheckFix => key === "link_headings" || key === "books_behind";

/** What a step asks for: several bank checks are one errand, told once. */
export function stepTodo(step: { key: string; checks: ReadonlyArray<{ count?: number }> }, locale: SupportedLocale): string | null {
  if (isGap(step.key)) return incompleteText({ fix: step.key, count: step.checks[0].count }, locale).text;
  return step.checks.length > 1 && (BANK as readonly string[]).includes(step.key) ? messages[locale].yearend.checks.todo.bank : checkTodo(step.key, locale);
}

const ORDER = [
  "suspense_nil", "tray_empty", "link_headings", "bank_covered", "bank_reconciled", "mark_reviewed", "add_balances", "loans_split", "ledger_in_step", "payroll_tied",
  "gst_periods_filed", "unpaid_suppliers_confirmed", "unpaid_customers_confirmed", "unpaid_lists_confirmed", "stock_entered", "assets_reviewed",
];

/** What the server knows about a check, in the reader's language. */
export function checkDetail(check: { detail: string; es: string }, locale: SupportedLocale): string {
  const text = locale === "es" ? check.es : check.detail.replace(/waiting for a code\b/g, "waiting for a category").replace(/\b(\d+) ([a-z ]+)\(s\)/g, (_match, count: string, name: string) => `${count} ${name}${count === "1" ? "" : "s"}`);
  return humanizeServerText(text, locale);
}

/** Checks whose detail only says the step again. The totals and the state of the unpaid lists come with the check of both. */
const SAID = new Set(["stock_entered", "link_headings", "books_behind", "mark_reviewed", "add_balances"]);
const UNPAID = new Set(["unpaid_suppliers_confirmed", "unpaid_customers_confirmed"]);

/** What the server adds to a step, when it is more than the step already says. */
export function stepDetail(step: { key: string; checks: ReadonlyArray<{ key: string; detail: string; es: string }> }, locale: SupportedLocale): string | undefined {
  if (SAID.has(step.key)) return undefined;
  return step.checks.filter((check) => !UNPAID.has(check.key) && !/^Review the \d+ asset\(s\) in the register and confirm\.$/.test(check.detail)).map((check) => checkDetail(check, locale)).join(" ") || undefined;
}

/** In the order that saves work: what changes the figures first, what only has to be confirmed last. */
export function inOrder<S extends { key: string }>(steps: readonly S[]): S[] {
  const place = (key: string) => { const index = ORDER.indexOf(key); return index < 0 ? ORDER.length : index; };
  return [...steps].sort((a, b) => place(a.key) - place(b.key));
}

/** The lines of the tax working come in English from the server, with the owner's own names inside. */
export function taxLineLabel(label: string, locale: SupportedLocale): string {
  const copy = messages[locale].yearend.bridge;
  const lines: ReadonlyArray<[string, string]> = [["Not allowable: ", copy.lines.notAllowable], ["Private share of ", copy.lines.private], ["Capital cost in expenses: ", copy.lines.capital]];
  if (label === "Balancing charge on assets sold") return copy.lines.balancing;
  const line = lines.find(([start]) => label.startsWith(start));
  return line ? line[1].replace("{name}", () => label.slice(line[0].length)) : `${copy.addBack}: ${label}`;
}
