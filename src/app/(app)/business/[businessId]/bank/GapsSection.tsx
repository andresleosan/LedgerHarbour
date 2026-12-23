"use client";

import { useState } from "react";

import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { DateRange } from "@/modules/bank/statement-periods";
import { formatDate } from "@/ui/format";
import { Button, Notice, useToast } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import local from "./bank.module.css";
import { errorText, fill, send, useLoad, type Ctx } from "./bank-shared";

type Coverage = { accountId: string; range: DateRange | null; gaps: DateRange[] };

/** The dates of an account no statement covers; nothing at all when there are none. `version` changes with its statements. */
export function AccountGaps({ ctx, account, version, onChanged }: { ctx: Ctx; account: MoneyAccountWithOpening; version: number; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.gaps;
  const toast = useToast();
  const coverage = useLoad<Coverage>(`${ctx.api}/bank/coverage?accountId=${encodeURIComponent(account.id)}&v=${version}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const confirm = async (gap: DateRange) => {
    setBusy(`${gap.from}_${gap.to}`); setError("");
    const result = await send(ctx, `${ctx.api}/bank/coverage`, "POST", { accountId: account.id, from: gap.from, to: gap.to });
    if (result.ok) { toast.show({ message: text.saved }); coverage.reload(); onChanged(); } else setError(errorText(copy, result.code));
    setBusy(null);
  };

  const gaps = coverage.data?.gaps ?? [];
  if (gaps.length === 0 && !error && !coverage.failed) return null;
  return (
    <div className={local.gaps} data-testid="bank-gaps">
      <h3 className={styles.subTitle}>{text.title}</h3>
      {coverage.failed && <Notice tone="error" action={<Button onClick={coverage.reload}>{copy.page.retry}</Button>}>{copy.page.loadError}</Notice>}
      <ul className={local.periods}>
        {gaps.map((gap) => {
          const range = fill(text.range, { start: formatDate(gap.from, ctx.locale), end: formatDate(gap.to, ctx.locale) });
          return (
            <li className={local.gap} key={`${gap.from}_${gap.to}`}>
              <p className={styles.rowTitle}>{range}</p>
              {ctx.canEdit ? <Button variant="quiet" disabled={busy !== null} onClick={() => void confirm(gap)}>{text.notUsed}<span className="sr-only"> ({account.name}, {range})</span></Button> : null}
            </li>
          );
        })}
      </ul>
      {error ? <Notice tone="error">{error}</Notice> : null}
    </div>
  );
}
