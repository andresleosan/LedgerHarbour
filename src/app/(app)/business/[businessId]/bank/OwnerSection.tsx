"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import type { OwnerMoneyLine } from "@/modules/bank/owner-money";
import { parsePounds, sumPence } from "@/modules/accounting/money";
import { formatDate, formatDateRange, formatMoney } from "@/ui/format";
import { Badge, Button, Field, TextInput } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { Disclosure, LoadGate } from "./bank-ui";
import { fill, today, useFocusOnErrors, useLoad, type Ctx } from "./bank-shared";

export function OwnerSection({ ctx }: { ctx: Ctx }) {
  const { copy } = ctx;
  const text = copy.owner;
  const [from, setFrom] = useState(() => { const start = new Date(); start.setFullYear(start.getFullYear() - 1); return start.toLocaleDateString("en-CA"); });
  const [to, setTo] = useState(today);
  const [applied, setApplied] = useState({ from, to });
  const [fields, setFields] = useState<{ to?: string }>({});
  const formRef = useFocusOnErrors(fields);
  const lines = useLoad<OwnerMoneyLine[]>(`${ctx.api}/bank/owner-money?from=${encodeURIComponent(applied.from)}&to=${encodeURIComponent(applied.to)}`);

  // Typing a date changes nothing on screen; "Show" applies the range.
  const show = (event: FormEvent) => {
    event.preventDefault();
    if (!from || !to || to < from) { setFields({ to: text.invalidRange }); return; }
    setFields({});
    setApplied({ from, to });
  };

  const sumOf = (data: OwnerMoneyLine[], out: boolean) => formatMoney(sumPence(data.filter((line) => (line.label === "owner_took_out") === out).map((line) => Math.abs(parsePounds(line.movement.amount)))));

  return (
    <section aria-labelledby="bank-owner-title">
      <Disclosure id="owner" headingId="bank-owner-title" title={text.title} forceOpen={Object.keys(fields).length > 0}>
        <p className={styles.muted}>{text.help}</p>
        <LoadGate load={lines} copy={copy}>
          {(data) => data.length === 0 ? <p className={styles.muted}>{text.empty}</p> : (
            <>
            <p className={styles.line}><strong>{fill(text.totals, { range: formatDateRange(applied.from, applied.to, ctx.locale), in: sumOf(data, false), out: sumOf(data, true) })}</strong></p>
            <ul className={styles.rows} aria-busy={lines.loading}>
              {data.map((line) => (
                <li className={styles.row} key={line.movement.id}>
                  <div className={styles.rowHead}>
                    <p className={styles.rowTitle}>{line.invoiceId ? <Link href={ctx.hrefFor(`/business/${ctx.businessId}/invoices/${line.invoiceId}`)}>{line.movement.narrative}</Link> : line.movement.narrative}</p>
                    <span className={styles.amount}>{formatMoney(Math.abs(parsePounds(line.movement.amount)))}</span>
                  </div>
                  <p className={styles.rowMeta}>{formatDate(line.movement.movementDate, ctx.locale)}</p>
                  <div className={styles.badges}><Badge tone="neutral">{text[line.label]}</Badge></div>
                </li>
              ))}
            </ul>
            </>
          )}
        </LoadGate>
        <Disclosure headingId="bank-owner-dates-title" title={text.changeDates} level={3} forceOpen={Object.keys(fields).length > 0}>
          <form className={`${styles.rowForm} ${styles.narrow}`} ref={formRef} onSubmit={show} noValidate>
            <div className={styles.grid2}>
              <Field label={text.from}>
                {(control) => <TextInput {...control} type="date" value={from} onChange={(event) => setFrom(event.target.value)} />}
              </Field>
              <Field label={text.to} error={fields.to}>
                {(control) => <TextInput {...control} type="date" value={to} onChange={(event) => setTo(event.target.value)} />}
              </Field>
            </div>
            <div className="lh-actions"><Button type="submit" variant="secondary">{text.show}</Button></div>
          </form>
        </Disclosure>
      </Disclosure>
    </section>
  );
}
