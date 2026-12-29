"use client";

import { useState } from "react";

import type { AccountHeading } from "@/modules/accounting/heading-service";
import { parsePounds } from "@/modules/accounting/money";
import type { Movement } from "@/modules/accounting/money-repository";
import type { CodingRule } from "@/modules/bank/repository";
import { formatDate, formatMoney } from "@/ui/format";
import { Badge, Notice, useToast } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { Disclosure, LoadGate } from "./bank-ui";
import { errorText, fill, send, useLoad, type Ctx } from "./bank-shared";

function RuleRow({ ctx, rule, headingName, onChanged }: { ctx: Ctx; rule: CodingRule; headingName: string; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.rules;
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [effects, setEffects] = useState<Movement[] | null>(null);
  const id = `rule-${rule.id}`;

  const toggle = async (isActive: boolean) => {
    setBusy(true); setError("");
    const result = await send<{ rule: CodingRule; pastEffects: Movement[] }>(ctx, `${ctx.api}/bank/rules/${rule.id}`, "PATCH", { isActive });
    if (result.ok) {
      setEffects(isActive ? null : result.body.pastEffects);
      toast.show({ message: isActive ? text.turnedOn : text.turnedOff });
      onChanged();
    } else setError(errorText(copy, result.code));
    setBusy(false);
  };

  return (
    <li className={styles.row}>
      <div className={styles.rowHead}>
        <p className={styles.rowTitle}>{fill(text.contains, { text: rule.descriptionContains })}</p>
        {ctx.canEdit ? (
          <label className="lh-choice" htmlFor={id}>
            <input id={id} type="checkbox" role="switch" checked={rule.isActive} disabled={busy} onChange={(event) => void toggle(event.target.checked)} />
            <span>{rule.isActive ? text.on : text.off}</span>
            <span className="sr-only"> {fill(text.switch, { text: rule.descriptionContains })}</span>
          </label>
        ) : <Badge tone={rule.isActive ? "positive" : "neutral"}>{rule.isActive ? text.on : text.off}</Badge>}
      </div>
      <p className={styles.rowMeta}>{text.direction[rule.direction]} · {headingName ? fill(text.codedAs, { heading: headingName }) : text.noHeading}</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {effects ? (
        effects.length === 0 ? <p className={styles.muted}>{text.previousNone}</p> : (
          <Disclosure headingId={`${id}-before`} title={fill(text.previousCount, { n: effects.length })} level={3}>
            <p className={styles.muted}>{text.previousHelp}</p>
            <ul className={styles.rows}>
              {effects.map((movement) => (
                <li className={styles.row} key={movement.id}>
                  <div className={styles.rowHead}>
                    <p className={styles.rowTitle}>{movement.narrative}</p>
                    <span className={styles.amount}>{formatMoney(parsePounds(movement.amount))}</span>
                  </div>
                  <p className={styles.rowMeta}>{formatDate(movement.movementDate, ctx.locale)}</p>
                </li>
              ))}
            </ul>
          </Disclosure>
        )
      ) : null}
    </li>
  );
}

export function RulesSection({ ctx }: { ctx: Ctx }) {
  const { copy } = ctx;
  const text = copy.rules;
  const rules = useLoad<CodingRule[]>(`${ctx.api}/bank/rules`);
  const headings = useLoad<AccountHeading[]>(`${ctx.api}/headings`);
  const nameOf = (id: string | null) => headings.data?.find((heading) => heading.id === id)?.displayName ?? "";
  const list = rules.data ?? [];
  const on = list.filter((rule) => rule.isActive).length;
  const count = rules.data === null ? undefined : list.length === 0 ? text.countNone : fill(text.count, { on, off: list.length - on });
  return (
    <section aria-labelledby="bank-rules-title">
      <Disclosure id="rules" headingId="bank-rules-title" title={text.title} count={count}>
        {list.length > 0 ? <p className={styles.muted}>{text.help}</p> : null}
        <LoadGate load={rules} copy={copy}>
          {(data) => data.length === 0 ? <p className={styles.muted}>{text.empty}</p> : (
            <ul className={styles.rows}>
              {data.map((rule) => <RuleRow key={rule.id} ctx={ctx} rule={rule} headingName={nameOf(rule.headingId)} onChanged={rules.reload} />)}
            </ul>
          )}
        </LoadGate>
      </Disclosure>
    </section>
  );
}
