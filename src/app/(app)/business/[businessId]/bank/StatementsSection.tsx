"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import { formatPence } from "@/modules/accounting/money";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { Reconciliation } from "@/modules/bank/statement-periods";
import { formatDate, formatMoney } from "@/ui/format";
import { AmountInput, Badge, Button, ButtonLink, EmptyState, Field, Notice, useToast } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { statementDates } from "../movements/import/import-shared";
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
  const [starts, setStarts] = useState(true);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fields, setFields] = useState<{ opening?: string; closing?: string }>({});
  const formRef = useFocusOnErrors(fields);
  const range = statementDates(period.periodStart, period.periodEnd, ctx.locale);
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

  // The first statement of an account that never said what it had says it for the owner, who can leave it out.
  const startsWith = item.startsAccount ? typedPounds(opening) : null;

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
    void patch({ action: "balances", openingPence, closingPence, ...(startsWith && starts ? { setOpening: true } : {}) }, text.balancesSaved);
  };

  const words = period.noActivity ? text.notUsed
    : differencePence === null ? text.differenceUnknown
    : differencePence === 0 ? `${text.opening} ${formatMoney(period.openingPence!)} · ${text.closing} ${formatMoney(period.closingPence!)}`
    : fill(differencePence < 0 ? text.appMore : text.appLess, { amount: formatMoney(Math.abs(differencePence)) });
  // What is fine is said in grey; only what needs a look has a badge.
  const doubtful = !checked && !period.noActivity && !ties;
  const state = period.noActivity ? text.unused : checked ? text.checked
    : differencePence === null ? text.noBalances
    : ties ? text.ties
    : text.noMatch;
  const hidden = <span className="sr-only"> {range}</span>;
  const canAct = ctx.canEdit && !checked && !period.noActivity;
  const opens = canAct && needsBalances;
  const leads = canAct && !needsBalances && !ties;

  return (
    <li className={leads || opens ? `${local.period} ${local.withArrow}` : local.period}>
      <div className={local.periodMain}>
        <p className={styles.rowTitle}>
          {/* The whole row is the control: it goes to the movements, or opens the balances here. */}
          {leads ? <Link className={local.whole} href={withLocale(`/business/${ctx.businessId}/movements`, `account=${encodeURIComponent(period.moneyAccountId)}&from=${period.periodStart}&to=${period.periodEnd}`, ctx.locale)}><span className="sr-only">{text.findDifference} </span>{range}</Link>
            : opens ? <button type="button" className={local.whole} aria-expanded={adding} disabled={busy} onClick={() => setAdding((current) => !current)}><span className="sr-only">{text.addBalances} </span>{range}</button>
            : range}
        </p>
        <p className={styles.rowMeta} id={`${id}-words`}>{words}{period.sourceFileName ? ` · ${period.sourceFileName}` : ""}</p>
      </div>
      <p className={local.state}>{doubtful ? <Badge tone="warning">{state}</Badge> : state}</p>
      {leads || opens ? <svg className={local.arrow} data-open={opens && adding} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={leads ? "M9 6l6 6-6 6" : "M6 9l6 6 6-6"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
      <div className={local.periodAction}>
        {canAct && !needsBalances && ties && <Button busy={busy} onClick={() => void patch({ action: "reconcile" }, text.markedChecked)}>{text.markChecked}{hidden}</Button>}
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
          {startsWith ? (
            <label className="lh-choice"><input type="checkbox" checked={starts} disabled={busy} onChange={(event) => setStarts(event.target.checked)} /><span>{fill(messages[ctx.locale].statementPdf.startsWith, { amount: formatMoney(startsWith), date: formatDate(period.periodStart, ctx.locale) })}</span></label>
          ) : null}
          <div className="lh-actions">
            <Button type="submit" variant="primary" busy={busy}>{text.saveBalances}{hidden}</Button>
          </div>
        </form>
      ) : null}
      {error ? <div className={local.wide}><Notice tone="error">{error}</Notice></div> : null}
    </li>
  );
}

const unchecked = ({ period }: Reconciliation) => !period.noActivity && period.status !== "reconciled";
/** What asks for something first, then what only waits to be marked, then the rest. */
const rankOf = (item: Reconciliation) => (!unchecked(item) ? 2 : item.ties ? 1 : 0);

/** Several statements that already match, marked with one tap. */
function MarkMatching({ ctx, items, onChanged }: { ctx: Ctx; items: Reconciliation[]; onChanged: () => void }) {
  const text = ctx.copy.statements;
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);

  const markAll = async () => {
    setBusy(true); setFailed([]);
    const left: string[] = [];
    for (const { period } of items) {
      const result = await send(ctx, `${ctx.api}/bank/periods/${period.id}`, "PATCH", { action: "reconcile" });
      if (!result.ok) left.push(statementDates(period.periodStart, period.periodEnd, ctx.locale));
    }
    const marked = items.length - left.length;
    if (marked > 0) { toast.show({ message: marked === 1 ? text.markedChecked : fill(text.markedMany, { n: marked }) }); onChanged(); }
    setFailed(left);
    setBusy(false);
  };

  return (
    <>
      {items.length >= 3 ? <div className={local.markMany}><Button variant="secondary" busy={busy} onClick={() => void markAll()}>{fill(text.markMany, { n: items.length })}</Button></div> : null}
      {failed.length > 0 ? <Notice tone="error">{fill(text.markManyFailed, { dates: failed.join(", ") })}</Notice> : null}
    </>
  );
}

/** One card per bank account: its statements, one row each, and only when some are missing, the dates without one. */
export function StatementsSection({ ctx, bankAccounts, periods, onChanged }: { ctx: Ctx; bankAccounts: MoneyAccountWithOpening[]; periods: Load<Reconciliation[]>; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.statements;
  if (bankAccounts.length === 0) {
    return (
      <section className="lh-card" aria-label={text.title}>
        {ctx.canEdit ? (
          <EmptyState title={copy.page.noBankAccountsTitle} body={copy.page.noBankAccounts} action={(
            <div className="lh-actions">
              <ButtonLink variant="primary" href={ctx.hrefFor(`/business/${ctx.businessId}/movements/import`)}>{text.importLink}</ButtonLink>
              <ButtonLink variant="secondary" href={ctx.hrefFor(`/business/${ctx.businessId}/settings/accounts`)}>{copy.page.settingsLink}</ButtonLink>
            </div>
          )} />
        ) : <p className={styles.muted}>{copy.page.noBankAccountsTitle}</p>}
      </section>
    );
  }
  return (
    <section className={styles.stack} aria-label={text.title}>
      <LoadGate load={periods} copy={copy} rows={3}>
        {(data) => {
          const sorted = [...data].sort((left, right) => right.period.periodStart.localeCompare(left.period.periodStart));
          return bankAccounts.map((account) => {
            const own = sorted.filter((item) => item.period.moneyAccountId === account.id).sort((left, right) => rankOf(left) - rankOf(right));
            return (
              <div className="lh-card" key={account.id}>
                <h2 className={styles.sectionTitle}>{account.name}</h2>
                {ctx.canEdit ? <MarkMatching ctx={ctx} items={own.filter((item) => rankOf(item) === 1)} onChanged={onChanged} /> : null}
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
