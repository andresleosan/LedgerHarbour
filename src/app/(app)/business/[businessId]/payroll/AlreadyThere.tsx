"use client";

import type { SupportedLocale } from "@/i18n/config";
import type { SameMonthRun } from "@/modules/payroll/repository";
import { formatDate, formatMoney } from "@/ui/format";
import { Button, Notice } from "@/ui/primitives";

import { fill } from "../sales/money-format";
import type { PayrollCopy } from "./employee-form";

/** The runs of the month that the one being added may be again. `all`: only all of them at once, so none is offered by itself. */
export interface Already { runs: SameMonthRun[]; all: boolean }

/** Asks whether what is being added takes their place, with the fewest answers that tell: the runs it replaces, or null for another pay. */
export function AlreadyThere({ already: { runs, all }, text, many, locale, onAnswer }: { already: Already; text: PayrollCopy["import"]["already"]; many: PayrollCopy["alreadyMany"]; locale: SupportedLocale; onAnswer(replaces: string[] | null): void }) {
  const one = runs.length === 1;
  const words = { count: runs.length, date: formatDate(runs[0].runDate, locale), amount: formatMoney(runs.reduce((total, run) => total + run.netPence, 0)) };
  return (
    <Notice
      tone="warning"
      title={one ? text.title : fill(many.title, words)}
      action={(
        <div className="lh-actions">
          <Button variant={all ? "primary" : "secondary"} onClick={() => onAnswer(runs.map((run) => run.id))}>{one ? text.replace : fill(many.replace, words)}</Button>
          {all ? null : runs.map((run) => (
            <Button key={run.id} variant="secondary" onClick={() => onAnswer([run.id])}>{fill(many.only, { date: formatDate(run.runDate, locale), amount: formatMoney(run.netPence) })}</Button>
          ))}
          <Button variant="quiet" onClick={() => onAnswer(null)}>{text.another}</Button>
        </div>
      )}
    >
      {fill(one ? text.body : all ? many.body : many.which, words)}
    </Notice>
  );
}
