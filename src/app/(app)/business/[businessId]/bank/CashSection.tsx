"use client";

import { useState, type FormEvent } from "react";

import { withLocale } from "@/i18n/locale";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { CashCount } from "@/modules/bank/cash";
import { formatMoney } from "@/ui/format";
import { AmountInput, Button, ButtonLink, Field, Notice, Select, TextInput } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { Disclosure } from "./bank-ui";
import { errorText, fill, send, today, typedPounds, useFocusOnErrors, type Ctx } from "./bank-shared";

type Fields = { account?: string; date?: string; counted?: string };

export function CashSection({ ctx, cashAccounts }: { ctx: Ctx; cashAccounts: MoneyAccountWithOpening[] }) {
  const { copy } = ctx;
  const text = copy.cash;
  const [accountId, setAccountId] = useState(cashAccounts[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const [counted, setCounted] = useState("");
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Fields>({});
  const [error, setError] = useState("");
  const [result, setResult] = useState<CashCount | null>(null);
  const formRef = useFocusOnErrors(fields);
  const chosen = cashAccounts.some((account) => account.id === accountId) ? accountId : cashAccounts[0]?.id ?? "";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const countedPence = typedPounds(counted);
    const next: Fields = {};
    if (countedPence === null || countedPence < 0) next.counted = text.countedInvalid;
    if (!date) next.date = text.dateInvalid;
    setFields(next); setError(""); setResult(null);
    if (countedPence === null || countedPence < 0 || !date) return;
    setBusy(true);
    const sent = await send<CashCount>(ctx, `${ctx.api}/bank/cash-counts`, "POST", { accountId: chosen, date, countedPence });
    if (sent.ok) setResult(sent.body);
    else if (sent.code === "INVALID_COUNT") setFields({ counted: copy.errors.INVALID_COUNT });
    else if (sent.code === "ACCOUNT_NOT_CASH" || sent.code === "ACCOUNT_NOT_FOUND") setFields({ account: errorText(copy, sent.code) });
    else setError(errorText(copy, sent.code));
    setBusy(false);
  };

  const difference = result?.differencePence ?? 0;
  return (
    <section aria-labelledby="bank-cash-title">
      <Disclosure id="cash" headingId="bank-cash-title" title={text.title} forceOpen={Object.keys(fields).length > 0 || error !== ""}>
        <p className={styles.muted}>{text.help}</p>
        {cashAccounts.length === 0 ? <p className={styles.muted}>{text.none}</p> : ctx.canEdit ? (
          <form className={`${styles.rowForm} ${styles.narrow}`} ref={formRef} onSubmit={(event) => void submit(event)} noValidate>
            {cashAccounts.length === 1 ? (
              <div>
                <p className={styles.line}>{text.account}: <strong>{cashAccounts[0].name}</strong></p>
                {fields.account ? <p className="lh-field-error" role="alert"><span>{fields.account}</span></p> : null}
              </div>
            ) : <Field label={text.account} error={fields.account}>
              {(control) => (
                <Select {...control} value={chosen} disabled={busy} onChange={(event) => setAccountId(event.target.value)}>
                  {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                </Select>
              )}
            </Field>}
            <div className={styles.grid2}>
              <Field label={text.date} error={fields.date}>
                {(control) => <TextInput {...control} type="date" value={date} disabled={busy} onChange={(event) => setDate(event.target.value)} />}
              </Field>
              <Field label={text.counted} error={fields.counted}>
                {(control) => <AmountInput {...control} value={counted} onValueChange={setCounted} disabled={busy} />}
              </Field>
            </div>
            {error ? <Notice tone="error">{error}</Notice> : null}
            <div className="lh-actions"><Button type="submit" variant="primary" busy={busy}>{text.submit}</Button></div>
          </form>
        ) : null}
        <div aria-live="polite">
          {result ? (
            <Notice tone={difference === 0 ? "success" : "warning"}>
              <ul className={styles.rows}>
                <li>{fill(text.bookIs, { amount: formatMoney(result.bookPence) })}</li>
                <li>{fill(text.countedIs, { amount: formatMoney(result.countedPence) })}</li>
                <li><strong>{difference === 0 ? text.match : fill(difference > 0 ? text.over : text.under, { amount: formatMoney(Math.abs(difference)) })}</strong></li>
              </ul>
              {difference !== 0 && ctx.canEdit ? (
                <div className={styles.stackTight}>
                  <p className={styles.line}>{difference > 0 ? text.overHelp : text.underHelp}</p>
                  <div className="lh-actions">
                    {difference > 0 ? <ButtonLink href={withLocale(`/business/${ctx.businessId}/sales`, "tab=takings", ctx.locale)}>{text.recordTakings}</ButtonLink> : (
                      <>
                        <ButtonLink href={withLocale(`/business/${ctx.businessId}/upload`, "", ctx.locale)}>{text.uploadReceipt}</ButtonLink>
                        <ButtonLink href={withLocale(`/business/${ctx.businessId}/movements`, "", ctx.locale)}>{text.movements}</ButtonLink>
                      </>
                    )}
                  </div>
                </div>
              ) : null}
            </Notice>
          ) : null}
        </div>
      </Disclosure>
    </section>
  );
}
