"use client";

import { useState } from "react";

import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { DateRange } from "@/modules/bank/statement-periods";
import { formatDate } from "@/ui/format";
import { Button, Notice, useToast } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { LoadGate } from "./bank-ui";
import { errorText, fill, send, useLoad, type Ctx } from "./bank-shared";

type Coverage = { accountId: string; range: DateRange | null; gaps: DateRange[] };

function AccountGaps({ ctx, account, onChanged }: { ctx: Ctx; account: MoneyAccountWithOpening; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.gaps;
  const toast = useToast();
  const coverage = useLoad<Coverage>(`${ctx.api}/bank/coverage?accountId=${encodeURIComponent(account.id)}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const confirm = async (gap: DateRange) => {
    setBusy(`${gap.from}_${gap.to}`); setError("");
    const result = await send(ctx, `${ctx.api}/bank/coverage`, "POST", { accountId: account.id, from: gap.from, to: gap.to });
    if (result.ok) { toast.show({ message: text.saved }); coverage.reload(); onChanged(); } else setError(errorText(copy, result.code));
    setBusy(null);
  };

  return (
    <div className={styles.stackTight}>
      <h3 className={styles.subTitle}>{account.name}</h3>
      <LoadGate load={coverage} copy={copy}>
        {(data) => data.range === null ? <p className={styles.muted}>{text.noStatements}</p> : data.gaps.length === 0 ? <p className={styles.muted}>{text.none}</p> : (
          <ul className={styles.rows}>
            {data.gaps.map((gap) => {
              const range = fill(text.range, { start: formatDate(gap.from, ctx.locale), end: formatDate(gap.to, ctx.locale) });
              return (
                <li className={styles.row} key={`${gap.from}_${gap.to}`}>
                  <p className={styles.rowTitle}>{range}</p>
                  {ctx.canEdit ? (
                    <div className="lh-row-actions">
                      <Button variant="secondary" disabled={busy !== null} onClick={() => void confirm(gap)}>{text.notUsed}<span className="sr-only"> ({account.name}, {range})</span></Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </LoadGate>
      {error ? <Notice tone="error">{error}</Notice> : null}
    </div>
  );
}

export function GapsSection({ ctx, bankAccounts, onChanged }: { ctx: Ctx; bankAccounts: MoneyAccountWithOpening[]; onChanged: () => void }) {
  return (
    <section className="lh-card" aria-labelledby="bank-gaps-title">
      <div className={styles.stack}>
        <h2 className={styles.sectionTitle} id="bank-gaps-title">{ctx.copy.gaps.title}</h2>
        <p className={styles.muted}>{ctx.copy.gaps.help}</p>
        {bankAccounts.map((account) => <AccountGaps key={account.id} ctx={ctx} account={account} onChanged={onChanged} />)}
      </div>
    </section>
  );
}
