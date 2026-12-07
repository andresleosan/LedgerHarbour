"use client";

import { useState, type FormEvent } from "react";

import { formatPence } from "@/modules/accounting/money";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { Reconciliation } from "@/modules/bank/statement-periods";
import { formatDate, formatMoney } from "@/ui/format";
import { AmountInput, Badge, Button, ButtonLink, EmptyState, Field, Notice, useToast } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { LoadGate } from "./bank-ui";
import { errorText, fill, send, typedPounds, useFocusOnErrors, type Ctx, type Load } from "./bank-shared";

function PeriodRow({ ctx, item, onChanged }: { ctx: Ctx; item: Reconciliation; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.statements;
  const toast = useToast();
  const { period, differencePence, ties } = item;
  const [opening, setOpening] = useState(period.openingPence === null ? "" : formatPence(period.openingPence));
  const [closing, setClosing] = useState(period.closingPence === null ? "" : formatPence(period.closingPence));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fields, setFields] = useState<{ opening?: string; closing?: string }>({});
  const formRef = useFocusOnErrors(fields);
  const range = fill(text.period, { start: formatDate(period.periodStart, ctx.locale), end: formatDate(period.periodEnd, ctx.locale) });
  const checked = period.status === "reconciled";
  const needsBalances = !period.noActivity && (period.openingPence === null || period.closingPence === null);
  const id = `period-${period.id}`;
  const signLabels = { positive: text.signCredit, negative: text.signOverdrawn };

  const patch = async (body: unknown, done: string) => {
    setBusy(true); setError("");
    const result = await send(ctx, `${ctx.api}/bank/periods/${period.id}`, "PATCH", body);
    if (result.ok) { toast.show({ message: done }); onChanged(); } else setError(errorText(copy, result.code));
    setBusy(false);
  };

  const saveBalances = (event: FormEvent) => {
    event.preventDefault();
    const openingPence = typedPounds(opening);
    const closingPence = typedPounds(closing);
    const next: { opening?: string; closing?: string } = {};
    if (openingPence === null) next.opening = text.balanceInvalid;
    if (closingPence === null) next.closing = text.balanceInvalid;
    setFields(next);
    setError("");
    if (openingPence === null || closingPence === null) return;
    void patch({ action: "balances", openingPence, closingPence }, text.balancesSaved);
  };

  const words = differencePence === null ? text.differenceUnknown
    : differencePence === 0 ? text.differenceMatch
    : fill(differencePence > 0 ? text.differenceMore : text.differenceLess, { amount: formatMoney(Math.abs(differencePence)) });

  return (
    <li className={styles.row}>
      <div className={styles.rowHead}>
        <p className={styles.rowTitle}>{range}</p>
        {checked ? <Badge tone="positive">{text.checked}</Badge> : null}
      </div>
      {period.sourceFileName ? <p className={styles.rowMeta}>{fill(text.source, { name: period.sourceFileName })}</p> : null}
      {period.noActivity ? <p className={styles.rowMeta}>{text.notUsed}</p> : (
        <>
          <p className={styles.rowMeta}>{text.opening}: {period.openingPence === null ? text.notGiven : formatMoney(period.openingPence)}</p>
          <p className={styles.rowMeta}>{text.closing}: {period.closingPence === null ? text.notGiven : formatMoney(period.closingPence)}</p>
          <p className={styles.line} id={`${id}-words`}>{words}</p>
        </>
      )}
      {ctx.canEdit && needsBalances && !checked ? (
        <form className={styles.rowForm} ref={formRef} onSubmit={saveBalances} aria-label={`${text.enterBalances}, ${range}`} noValidate>
          <p className={styles.muted}>{text.enterBalances}</p>
          <div className={styles.grid2}>
            <Field label={text.openingLabel} error={fields.opening}>
              {(control) => <AmountInput {...control} signed signLabels={signLabels} value={opening} onValueChange={setOpening} disabled={busy} />}
            </Field>
            <Field label={text.closingLabel} error={fields.closing}>
              {(control) => <AmountInput {...control} signed signLabels={signLabels} value={closing} onValueChange={setClosing} disabled={busy} />}
            </Field>
          </div>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <div className="lh-row-actions">
            <Button type="submit" variant="secondary" busy={busy}>{text.saveBalances}<span className="sr-only"> {range}</span></Button>
          </div>
        </form>
      ) : null}
      {ctx.canEdit && !checked && !period.noActivity && !needsBalances ? (
        <div className={styles.stackTight}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <div className="lh-row-actions">
            <Button variant="secondary" disabled={busy || !ties} aria-describedby={ties ? undefined : `${id}-hint`} onClick={() => void patch({ action: "reconcile" }, text.markedChecked)}>
              {text.markChecked}<span className="sr-only"> {range}</span>
            </Button>
          </div>
          {!ties ? <p className={styles.muted} id={`${id}-hint`}>{text.cannotCheck}</p> : null}
        </div>
      ) : null}
    </li>
  );
}

export function StatementsSection({ ctx, bankAccounts, periods, onChanged }: { ctx: Ctx; bankAccounts: MoneyAccountWithOpening[]; periods: Load<Reconciliation[]>; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.statements;
  return (
    <section className="lh-card" aria-labelledby="bank-statements-title">
      <div className={styles.stack}>
        <h2 className={styles.sectionTitle} id="bank-statements-title">{text.title}</h2>
        {bankAccounts.length === 0 ? (
          <EmptyState
            title={copy.page.noBankAccountsTitle}
            body={copy.page.noBankAccounts}
            action={<ButtonLink variant="secondary" href={ctx.hrefFor(`/business/${ctx.businessId}/settings/accounts`)}>{copy.page.settingsLink}</ButtonLink>}
          />
        ) : (
          <>
            <p className={styles.muted}>{text.help}</p>
            <div className="lh-actions"><ButtonLink variant="secondary" href={ctx.hrefFor(`/business/${ctx.businessId}/movements/import`)}>{text.importLink}</ButtonLink></div>
            <LoadGate load={periods} copy={copy} rows={3}>
              {(data) => {
                const sorted = [...data].sort((left, right) => right.period.periodStart.localeCompare(left.period.periodStart));
                return bankAccounts.map((account) => {
                  const own = sorted.filter((item) => item.period.moneyAccountId === account.id);
                  return (
                    <div className={styles.stackTight} key={account.id}>
                      <h3 className={styles.subTitle}>{account.name}</h3>
                      {own.length === 0 ? <p className={styles.muted}>{text.empty}</p> : (
                        <ul className={styles.rows}>
                          {own.map((item) => <PeriodRow key={item.period.id} ctx={ctx} item={item} onChanged={onChanged} />)}
                        </ul>
                      )}
                    </div>
                  );
                });
              }}
            </LoadGate>
          </>
        )}
      </div>
    </section>
  );
}
