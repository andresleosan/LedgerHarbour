import { messages, type SupportedLocale } from "@/i18n/config";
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
  gst_periods_filed: { href: "/gst", anchor: false },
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

/** What a step asks for: several bank checks are one errand, told once. */
export function stepTodo(step: { key: string; checks: readonly unknown[] }, locale: SupportedLocale): string | null {
  return step.checks.length > 1 && (BANK as readonly string[]).includes(step.key) ? messages[locale].yearend.checks.todo.bank : checkTodo(step.key, locale);
}
