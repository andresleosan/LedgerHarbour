"use client";

import { useState, type FormEvent } from "react";

import { formatPence } from "@/modules/accounting/money";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { Reconciliation } from "@/modules/bank/statement-periods";
import { formatDate, formatMoney } from "@/ui/format";
import { AmountInput, Badge, Button, ButtonLink, EmptyState, Field, Notice, useToast } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import local from "./bank.module.css";
import { LoadGate } from "./bank-ui";
import { AccountGaps } from "./GapsSection";
import { errorText, fill, send, typedPounds, useFocusOnErrors, type Ctx, type Load } from "./bank-shared";

function PeriodRow({ ctx, item, onChanged }: { ctx: Ctx; item: Reconciliation; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.statements;
  const toast = useToast();
  const { period, differencePence, ties } = item;
  const [opening, setOpening] = useState(period.openingPence === null ? "" : formatPence(period.openingPence));
  const [closing, setClosing] = useState(period.closingPence === null ? "" : formatPence(period.closingPence));
  const [adding, setAdding] = useState(false);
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

  const words = period.noActivity ? text.notUsed
    : differencePence === null ? text.differenceUnknown
    : differencePence === 0 ? `${text.opening} ${formatMoney(period.openingPence!)} · ${text.closing} ${formatMoney(period.closingPence!)}`
    : fill(differencePence > 0 ? text.differenceMore : text.differenceLess, { amount: formatMoney(Math.abs(differencePence)) });
  const state = checked ? <Badge tone="positive">{period.noActivity ? text.unused : text.checked}</Badge>
    : period.noActivity ? <Badge tone="neutral">{text.unused}</Badge>
    : differencePence === null ? <Badge tone="warning">{text.noBalances}</Badge>
    : ties ? <Badge tone="positive">{text.ties}</Badge>
    : <Badge tone="warning">{fill(differencePence > 0 ? text.missing : text.extra, { amount: formatMoney(Math.abs(differencePence)) })}</Badge>;
  const hidden = <span className="sr-only"> {range}</span>;
  const canAct = ctx.canEdit && !checked && !period.noActivity;

  return (
    <li className={local.period}>
      <div className={local.periodMain}>
        <p className={styles.rowTitle}>{range}</p>
        <p className={styles.rowMeta} id={`${id}-words`}>{words}{period.sourceFileName ? ` · ${period.sourceFileName}` : ""}</p>
      </div>
      <div className={local.state}>{state}</div>
      <div className={local.periodAction}>
        {canAct && needsBalances && <Button aria-expanded={adding} disabled={busy} onClick={() => setAdding((current) => !current)}>{text.addBalances}{hidden}</Button>}
        {canAct && !needsBalances && ties && <Button busy={busy} onClick={() => void patch({ action: "reconcile" }, text.markedChecked)}>{text.markChecked}{hidden}</Button>}
        {canAct && !needsBalances && !ties && <ButtonLink href={ctx.hrefFor(`/business/${ctx.businessId}/movements`)}>{text.seeMovements}{hidden}</ButtonLink>}
      </div>
      {canAct && needsBalances && adding ? (
        <form className={`${styles.rowForm} ${local.wide}`} ref={formRef} onSubmit={saveBalances} aria-label={`${text.enterBalances}, ${range}`} noValidate>
          <div className={styles.grid2}>
            <Field label={text.openingLabel} error={fields.opening}>
              {(control) => <AmountInput {...control} signed signLabels={signLabels} value={opening} onValueChange={setOpening} disabled={busy} />}
            </Field>
            <Field label={text.closingLabel} error={fields.closing}>
              {(control) => <AmountInput {...control} signed signLabels={signLabels} value={closing} onValueChange={setClosing} disabled={busy} />}
            </Field>
          </div>
          <div className="lh-actions">
            <Button type="submit" variant="primary" busy={busy}>{text.saveBalances}{hidden}</Button>
          </div>
        </form>
      ) : null}
      {error ? <div className={local.wide}><Notice tone="error">{error}</Notice></div> : null}
    </li>
  );
}

/** One card per bank account: its statements, one row each, and only when some are missing, the dates without one. */
export function StatementsSection({ ctx, bankAccounts, periods, onChanged }: { ctx: Ctx; bankAccounts: MoneyAccountWithOpening[]; periods: Load<Reconciliation[]>; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.statements;
  if (bankAccounts.length === 0) {
    return (
      <section className="lh-card" aria-label={text.title}>
        <EmptyState title={copy.page.noBankAccountsTitle} body={copy.page.noBankAccounts}
          action={<ButtonLink variant="secondary" href={ctx.hrefFor(`/business/${ctx.businessId}/settings/accounts`)}>{copy.page.settingsLink}</ButtonLink>} />
      </section>
    );
  }
  return (
    <section className={styles.stack} aria-label={text.title}>
      <LoadGate load={periods} copy={copy} rows={3}>
        {(data) => {
          const sorted = [...data].sort((left, right) => right.period.periodStart.localeCompare(left.period.periodStart));
          return bankAccounts.map((account) => {
            const own = sorted.filter((item) => item.period.moneyAccountId === account.id);
            return (
              <div className="lh-card" key={account.id}>
                <h2 className={styles.sectionTitle}>{account.name}</h2>
                {own.length === 0 ? <p className={`${styles.muted} ${local.none}`}>{text.empty}</p> : (
                  <ul className={local.periods}>
                    {own.map((item) => <PeriodRow key={item.period.id} ctx={ctx} item={item} onChanged={onChanged} />)}
                  </ul>
                )}
                {own.length > 0 && <AccountGaps ctx={ctx} account={account} version={own.length} onChanged={onChanged} />}
              </div>
            );
          });
        }}
      </LoadGate>
    </section>
  );
}
