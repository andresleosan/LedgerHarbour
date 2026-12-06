"use client";

import Link from "next/link";
import { use, useEffect, useState, type FormEvent } from "react";

import { messages } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import type { Movement } from "@/modules/accounting/money-repository";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { LoanWithBalance } from "@/modules/bank/loans";
import type { CashCount } from "@/modules/bank/cash";
import type { OwnerMoneyLine } from "@/modules/bank/owner-money";
import type { CodingRule } from "@/modules/bank/repository";
import type { DateRange, Reconciliation } from "@/modules/bank/statement-periods";
import { useUrlLocale } from "@/ui/useUrlLocale";

type Copy = typeof messages.en.bank;
type Ctx = { api: string; copy: Copy; pounds: (pence: number) => string; date: (iso: string) => string };
type Sent<T> = { ok: true; body: T } | { ok: false; code?: string };
type Coverage = { accountId: string; range: DateRange | null; gaps: DateRange[] };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
const today = () => new Date().toLocaleDateString("en-CA");

/** Pounds typed by the owner ("1250.40", "£1,250", "-5"), as pence; null when it is not an amount. */
function typedPounds(text: string): number | null {
  try {
    return parsePounds(text.trim().replace(/^(-?)£/, "$1").replace(/,/g, ""));
  } catch {
    return null;
  }
}

async function send<T>(url: string, method: "POST" | "PATCH", body: unknown): Promise<Sent<T>> {
  try {
    const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
    return response.ok ? { ok: true, body: payload as T } : { ok: false, code: payload.error?.code };
  } catch {
    return { ok: false };
  }
}

const errorText = (copy: Copy, code: string | undefined) => code && code in copy.errors ? copy.errors[code as keyof Copy["errors"]] : copy.page.saveError;

/** Loads a JSON endpoint; `reload` fetches it again and keeps the old data on screen meanwhile. */
function useLoad<T>(url: string) {
  const [tick, setTick] = useState(0);
  const key = `${url}#${tick}`;
  const [state, setState] = useState<{ key: string; data: T | null; failed: boolean }>({ key: "", data: null, failed: false });
  useEffect(() => {
    let current = true;
    fetch(url)
      .then((response) => { if (!response.ok) throw new Error(); return response.json() as Promise<T>; })
      .then((data) => { if (current) setState({ key, data, failed: false }); })
      .catch(() => { if (current) setState((previous) => ({ key, data: previous.data, failed: true })); });
    return () => { current = false; };
  }, [url, key]);
  return { data: state.data, loading: state.key !== key, failed: state.key === key && state.failed, reload: () => setTick((value) => value + 1) };
}

function LoadNotice({ copy, loading, failed, empty, reload }: { copy: Copy; loading: boolean; failed: boolean; empty: boolean; reload: () => void }) {
  return (
    <>
      {loading && empty && <p className="money-hint" role="status">{copy.page.loading}</p>}
      {failed && (
        <div role="alert">
          <p className="page-error">{copy.page.loadError}</p>
          <div className="page-actions"><button className="tertiary-button" type="button" onClick={reload}>{copy.page.retry}</button></div>
        </div>
      )}
    </>
  );
}

function PeriodRow({ ctx, item, onChanged }: { ctx: Ctx; item: Reconciliation; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.statements;
  const { period, differencePence, ties } = item;
  const [opening, setOpening] = useState(period.openingPence === null ? "" : formatPence(period.openingPence));
  const [closing, setClosing] = useState(period.closingPence === null ? "" : formatPence(period.closingPence));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const range = fill(text.period, { start: ctx.date(period.periodStart), end: ctx.date(period.periodEnd) });
  const checked = period.status === "reconciled";
  const needsBalances = !period.noActivity && (period.openingPence === null || period.closingPence === null);
  const id = `period-${period.id}`;

  const patch = async (body: unknown, done: string) => {
    setBusy(true); setError(""); setStatus("");
    const result = await send(`${ctx.api}/bank/periods/${period.id}`, "PATCH", body);
    if (result.ok) { setStatus(done); onChanged(); } else setError(errorText(copy, result.code));
    setBusy(false);
  };

  const saveBalances = (event: FormEvent) => {
    event.preventDefault();
    const openingPence = typedPounds(opening);
    const closingPence = typedPounds(closing);
    if (openingPence === null || closingPence === null) { setError(text.balanceInvalid); return; }
    void patch({ action: "balances", openingPence, closingPence }, text.balancesSaved);
  };

  const words = differencePence === null ? text.differenceUnknown
    : differencePence === 0 ? text.differenceMatch
    : fill(differencePence > 0 ? text.differenceMore : text.differenceLess, { amount: ctx.pounds(Math.abs(differencePence)) });

  return (
    <li className="settings-item movement-row">
      <div>
        <strong>{range}</strong>
        {period.sourceFileName && <small>{fill(text.source, { name: period.sourceFileName })}</small>}
        {period.noActivity ? <small>{text.notUsed}</small> : (
          <>
            <small>{text.opening}: {period.openingPence === null ? text.notGiven : ctx.pounds(period.openingPence)}</small>
            <small>{text.closing}: {period.closingPence === null ? text.notGiven : ctx.pounds(period.closingPence)}</small>
            <small id={`${id}-words`}>{words}</small>
          </>
        )}
        {needsBalances && !checked && (
          <form onSubmit={saveBalances} aria-label={`${text.enterBalances}, ${range}`}>
            <p className="money-hint">{text.enterBalances}</p>
            <div className="money-dates">
              <div className="money-field">
                <label htmlFor={`${id}-opening`}>{text.openingLabel}</label>
                <input className="page-input" id={`${id}-opening`} inputMode="decimal" autoComplete="off" value={opening} disabled={busy} onChange={(event) => setOpening(event.target.value)} />
              </div>
              <div className="money-field">
                <label htmlFor={`${id}-closing`}>{text.closingLabel}</label>
                <input className="page-input" id={`${id}-closing`} inputMode="decimal" autoComplete="off" value={closing} disabled={busy} onChange={(event) => setClosing(event.target.value)} />
              </div>
            </div>
            <div className="page-actions"><button className="secondary-button" type="submit" disabled={busy}>{text.saveBalances}</button></div>
          </form>
        )}
        {error && <p className="page-error" role="alert">{error}</p>}
        <p className="page-feedback" role="status" aria-live="polite">{status}</p>
      </div>
      <div className="movement-side">
        {checked ? <span className="movement-origin">{text.checked}</span> : !period.noActivity && !needsBalances && (
          <div className="page-actions">
            <button className="primary-button" type="button" disabled={busy || !ties} aria-describedby={ties ? undefined : `${id}-hint`} onClick={() => void patch({ action: "reconcile" }, text.markedChecked)}>
              {text.markChecked}<span className="sr-only"> {range}</span>
            </button>
            {!ties && <p className="money-hint" id={`${id}-hint`}>{text.cannotCheck}</p>}
          </div>
        )}
      </div>
    </li>
  );
}

function StatementsSection({ ctx, bankAccounts, periods, onChanged, importHref }: { ctx: Ctx; bankAccounts: MoneyAccountWithOpening[]; periods: Reconciliation[]; onChanged: () => void; importHref: string }) {
  const text = ctx.copy.statements;
  const sorted = [...periods].sort((left, right) => right.period.periodStart.localeCompare(left.period.periodStart));
  return (
    <>
      <p className="money-hint">{text.help}</p>
      <div className="page-actions"><Link className="money-link" href={importHref}>{text.importLink}</Link></div>
      {bankAccounts.map((account) => {
        const own = sorted.filter((item) => item.period.moneyAccountId === account.id);
        return (
          <div key={account.id}>
            <h3>{account.name}</h3>
            {own.length === 0 ? <p className="page-empty">{text.empty}</p> : (
              <ul className="settings-items movement-list">
                {own.map((item) => <PeriodRow key={item.period.id} ctx={ctx} item={item} onChanged={onChanged} />)}
              </ul>
            )}
          </div>
        );
      })}
    </>
  );
}

function AccountGaps({ ctx, account, onChanged }: { ctx: Ctx; account: MoneyAccountWithOpening; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.gaps;
  const coverage = useLoad<Coverage>(`${ctx.api}/bank/coverage?accountId=${encodeURIComponent(account.id)}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const confirm = async (gap: DateRange) => {
    const key = `${gap.from}_${gap.to}`;
    setBusy(key); setError(""); setStatus("");
    const result = await send(`${ctx.api}/bank/coverage`, "POST", { accountId: account.id, from: gap.from, to: gap.to });
    if (result.ok) { setStatus(text.saved); coverage.reload(); onChanged(); } else setError(errorText(copy, result.code));
    setBusy(null);
  };

  const data = coverage.data;
  return (
    <div>
      <h3>{account.name}</h3>
      <LoadNotice copy={copy} loading={coverage.loading} failed={coverage.failed} empty={data === null} reload={coverage.reload} />
      {data && (data.range === null ? <p className="page-empty">{text.noStatements}</p> : data.gaps.length === 0 ? <p className="page-empty">{text.none}</p> : (
        <ul className="settings-items movement-list">
          {data.gaps.map((gap) => {
            const range = fill(text.range, { start: ctx.date(gap.from), end: ctx.date(gap.to) });
            return (
              <li className="settings-item movement-row" key={`${gap.from}_${gap.to}`}>
                <div><strong>{range}</strong></div>
                <div className="movement-side">
                  <button className="secondary-button" type="button" disabled={busy !== null} onClick={() => void confirm(gap)}>{text.notUsed}<span className="sr-only"> ({account.name}, {range})</span></button>
                </div>
              </li>
            );
          })}
        </ul>
      ))}
      {error && <p className="page-error" role="alert">{error}</p>}
      <p className="page-feedback" role="status" aria-live="polite">{status}</p>
    </div>
  );
}

function CashSection({ ctx, cashAccounts }: { ctx: Ctx; cashAccounts: MoneyAccountWithOpening[] }) {
  const { copy } = ctx;
  const text = copy.cash;
  const [accountId, setAccountId] = useState(cashAccounts[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const [counted, setCounted] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<CashCount | null>(null);
  const chosen = cashAccounts.some((account) => account.id === accountId) ? accountId : cashAccounts[0]?.id ?? "";

  if (cashAccounts.length === 0) return <p className="page-empty">{text.none}</p>;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const countedPence = typedPounds(counted);
    setError(""); setResult(null);
    if (countedPence === null || countedPence < 0 || !date) { setError(copy.errors.INVALID_COUNT); return; }
    setBusy(true);
    const sent = await send<CashCount>(`${ctx.api}/bank/cash-counts`, "POST", { accountId: chosen, date, countedPence });
    if (sent.ok) setResult(sent.body); else setError(errorText(copy, sent.code));
    setBusy(false);
  };

  const difference = result?.differencePence ?? 0;
  return (
    <>
      <p className="money-hint">{text.help}</p>
      <form className="money-form" onSubmit={(event) => void submit(event)}>
        <div className="money-field">
          <label htmlFor="cash-account">{text.account}</label>
          <select className="page-input" id="cash-account" value={chosen} disabled={busy} onChange={(event) => setAccountId(event.target.value)}>
            {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
          </select>
        </div>
        <div className="money-dates">
          <div className="money-field">
            <label htmlFor="cash-date">{text.date}</label>
            <input className="page-input" id="cash-date" type="date" value={date} disabled={busy} onChange={(event) => setDate(event.target.value)} />
          </div>
          <div className="money-field">
            <label htmlFor="cash-counted">{text.counted}</label>
            <input className="page-input" id="cash-counted" inputMode="decimal" autoComplete="off" value={counted} disabled={busy} onChange={(event) => setCounted(event.target.value)} />
          </div>
        </div>
        <div className="page-actions"><button className="primary-button" type="submit" disabled={busy}>{text.submit}</button></div>
      </form>
      {error && <p className="page-error" role="alert">{error}</p>}
      <div role="status" aria-live="polite">
        {result && (
          <ul>
            <li>{fill(text.bookIs, { amount: ctx.pounds(result.bookPence) })}</li>
            <li>{fill(text.countedIs, { amount: ctx.pounds(result.countedPence) })}</li>
            <li><strong>{difference === 0 ? text.match : fill(difference > 0 ? text.over : text.under, { amount: ctx.pounds(Math.abs(difference)) })}</strong></li>
          </ul>
        )}
      </div>
    </>
  );
}

function LoansSection({ ctx }: { ctx: Ctx }) {
  const { copy } = ctx;
  const text = copy.loans;
  const loans = useLoad<LoanWithBalance[]>(`${ctx.api}/bank/loans`);
  const [lender, setLender] = useState("");
  const [amount, setAmount] = useState("");
  const [drawnOn, setDrawnOn] = useState(today);
  const [line, setLine] = useState("");
  const [loanId, setLoanId] = useState("");
  const [capital, setCapital] = useState("");
  const [interest, setInterest] = useState("");
  const [busy, setBusy] = useState<"add" | "repay" | null>(null);
  const [addError, setAddError] = useState("");
  const [repayError, setRepayError] = useState("");
  const [status, setStatus] = useState("");

  const addLoan = async (event: FormEvent) => {
    event.preventDefault();
    setAddError(""); setStatus("");
    const principalPence = typedPounds(amount);
    if (!lender.trim() || principalPence === null || principalPence <= 0 || !drawnOn) { setAddError(text.invalid); return; }
    setBusy("add");
    const result = await send(`${ctx.api}/bank/loans`, "POST", { lender: lender.trim(), principalPence, drawnOn });
    if (result.ok) { setStatus(text.added); setLender(""); setAmount(""); loans.reload(); } else setAddError(errorText(copy, result.code));
    setBusy(null);
  };

  const repay = async (event: FormEvent) => {
    event.preventDefault();
    setRepayError(""); setStatus("");
    const capitalPence = typedPounds(capital);
    const interestPence = typedPounds(interest);
    if (!line.trim() || !loanId || capitalPence === null || interestPence === null || capitalPence < 0 || interestPence < 0) { setRepayError(text.repayInvalid); return; }
    setBusy("repay");
    const result = await send(`${ctx.api}/bank/loans/repayments`, "POST", { movementId: line.trim(), loanId, capitalPence, interestPence });
    if (result.ok) { setStatus(text.recorded); setLine(""); setCapital(""); setInterest(""); loans.reload(); } else setRepayError(errorText(copy, result.code));
    setBusy(null);
  };

  const list = loans.data ?? [];
  return (
    <>
      <p className="money-hint">{text.help}</p>
      <LoadNotice copy={copy} loading={loans.loading} failed={loans.failed} empty={loans.data === null} reload={loans.reload} />
      {loans.data && (list.length === 0 ? <p className="page-empty">{text.empty}</p> : (
        <ul className="settings-items movement-list">
          {list.map((loan) => (
            <li className="settings-item movement-row" key={loan.id}>
              <div>
                <strong>{loan.lender}</strong>
                <small>{fill(text.borrowedOn, { date: ctx.date(loan.drawnOn) })}</small>
                <small>{fill(text.borrowed, { amount: ctx.pounds(loan.principalPence) })}</small>
              </div>
              <div className="movement-side"><span className="movement-amount">{loan.outstandingPence > 0 && loan.isActive ? fill(text.outstanding, { amount: ctx.pounds(loan.outstandingPence) }) : text.paidOff}</span></div>
            </li>
          ))}
        </ul>
      ))}

      <h3>{text.addTitle}</h3>
      <form className="money-form" onSubmit={(event) => void addLoan(event)}>
        <div className="money-field">
          <label htmlFor="loan-lender">{text.lender}</label>
          <input className="page-input" id="loan-lender" maxLength={120} value={lender} disabled={busy !== null} onChange={(event) => setLender(event.target.value)} />
        </div>
        <div className="money-dates">
          <div className="money-field">
            <label htmlFor="loan-amount">{text.amount}</label>
            <input className="page-input" id="loan-amount" inputMode="decimal" autoComplete="off" value={amount} disabled={busy !== null} onChange={(event) => setAmount(event.target.value)} />
          </div>
          <div className="money-field">
            <label htmlFor="loan-date">{text.drawnOn}</label>
            <input className="page-input" id="loan-date" type="date" value={drawnOn} disabled={busy !== null} onChange={(event) => setDrawnOn(event.target.value)} />
          </div>
        </div>
        {addError && <p className="page-error" role="alert">{addError}</p>}
        <div className="page-actions"><button className="primary-button" type="submit" disabled={busy !== null}>{text.add}</button></div>
      </form>

      <h3>{text.repayTitle}</h3>
      <p className="money-hint">{text.repayHelp}</p>
      <form className="money-form" onSubmit={(event) => void repay(event)}>
        <div className="money-field">
          <label htmlFor="repay-line">{text.line}</label>
          <input className="page-input" id="repay-line" autoComplete="off" aria-describedby="repay-line-help" value={line} disabled={busy !== null} onChange={(event) => setLine(event.target.value)} />
          <p className="money-hint" id="repay-line-help">{text.lineHelp}</p>
        </div>
        <div className="money-field">
          <label htmlFor="repay-loan">{text.loan}</label>
          <select className="page-input" id="repay-loan" value={loanId} disabled={busy !== null} onChange={(event) => setLoanId(event.target.value)}>
            <option value="">{text.chooseLoan}</option>
            {list.filter((loan) => loan.isActive).map((loan) => <option key={loan.id} value={loan.id}>{loan.lender}</option>)}
          </select>
        </div>
        <div className="money-dates">
          <div className="money-field">
            <label htmlFor="repay-capital">{text.capital}</label>
            <input className="page-input" id="repay-capital" inputMode="decimal" autoComplete="off" value={capital} disabled={busy !== null} onChange={(event) => setCapital(event.target.value)} />
          </div>
          <div className="money-field">
            <label htmlFor="repay-interest">{text.interest}</label>
            <input className="page-input" id="repay-interest" inputMode="decimal" autoComplete="off" value={interest} disabled={busy !== null} onChange={(event) => setInterest(event.target.value)} />
          </div>
        </div>
        {repayError && <p className="page-error" role="alert">{repayError}</p>}
        <div className="page-actions"><button className="primary-button" type="submit" disabled={busy !== null}>{text.record}</button></div>
      </form>
      <p className="page-feedback" role="status" aria-live="polite">{status}</p>
    </>
  );
}

function RuleRow({ ctx, rule, headingName, onChanged }: { ctx: Ctx; rule: CodingRule; headingName: string; onChanged: () => void }) {
  const { copy } = ctx;
  const text = copy.rules;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [effects, setEffects] = useState<Movement[] | null>(null);
  const id = `rule-${rule.id}`;

  const toggle = async (isActive: boolean) => {
    setBusy(true); setError(""); setStatus("");
    const result = await send<{ rule: CodingRule; pastEffects: Movement[] }>(`${ctx.api}/bank/rules/${rule.id}`, "PATCH", { isActive });
    if (result.ok) {
      setEffects(isActive ? null : result.body.pastEffects);
      setStatus(isActive ? text.turnedOn : text.turnedOff);
      onChanged();
    } else setError(errorText(copy, result.code));
    setBusy(false);
  };

  return (
    <li className="settings-item movement-row">
      <div>
        <strong>{fill(text.contains, { text: rule.descriptionContains })}</strong>
        <small>{text.direction[rule.direction]}</small>
        <small>{headingName ? fill(text.codedAs, { heading: headingName }) : text.noHeading}</small>
        {effects && (
          <div>
            <h4>{text.previousTitle}</h4>
            <p className="money-hint">{text.previousHelp}</p>
            {effects.length === 0 ? <p className="page-empty">{text.previousNone}</p> : (
              <ul className="settings-items movement-list">
                {effects.map((movement) => (
                  <li className="settings-item movement-row" key={movement.id}>
                    <div><strong>{movement.narrative}</strong><small>{ctx.date(movement.movementDate)}</small></div>
                    <div className="movement-side"><span className="movement-amount">{ctx.pounds(parsePounds(movement.amount))}</span></div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {error && <p className="page-error" role="alert">{error}</p>}
        <p className="page-feedback" role="status" aria-live="polite">{status}</p>
      </div>
      <div className="movement-side">
        <label htmlFor={id}>
          <input id={id} type="checkbox" role="switch" checked={rule.isActive} disabled={busy} onChange={(event) => void toggle(event.target.checked)} />
          {" "}{rule.isActive ? text.on : text.off}
          <span className="sr-only"> {fill(text.switch, { text: rule.descriptionContains })}</span>
        </label>
      </div>
    </li>
  );
}

function RulesSection({ ctx }: { ctx: Ctx }) {
  const { copy } = ctx;
  const text = copy.rules;
  const rules = useLoad<CodingRule[]>(`${ctx.api}/bank/rules`);
  const headings = useLoad<AccountHeading[]>(`${ctx.api}/headings`);
  const nameOf = (id: string | null) => headings.data?.find((heading) => heading.id === id)?.displayName ?? "";
  return (
    <>
      <p className="money-hint">{text.help}</p>
      <LoadNotice copy={copy} loading={rules.loading} failed={rules.failed} empty={rules.data === null} reload={rules.reload} />
      {rules.data && (rules.data.length === 0 ? <p className="page-empty">{text.empty}</p> : (
        <ul className="settings-items movement-list">
          {rules.data.map((rule) => <RuleRow key={rule.id} ctx={ctx} rule={rule} headingName={nameOf(rule.headingId)} onChanged={rules.reload} />)}
        </ul>
      ))}
    </>
  );
}

function OwnerSection({ ctx }: { ctx: Ctx }) {
  const { copy } = ctx;
  const text = copy.owner;
  const [from, setFrom] = useState(() => { const start = new Date(); start.setFullYear(start.getFullYear() - 1); return start.toLocaleDateString("en-CA"); });
  const [to, setTo] = useState(today);
  const valid = Boolean(from) && Boolean(to) && to >= from;
  const [applied, setApplied] = useState({ from, to });
  useEffect(() => { if (valid) setApplied({ from, to }); }, [valid, from, to]);
  const lines = useLoad<OwnerMoneyLine[]>(`${ctx.api}/bank/owner-money?from=${encodeURIComponent(applied.from)}&to=${encodeURIComponent(applied.to)}`);
  return (
    <>
      <p className="money-hint">{text.help}</p>
      <div className="money-dates">
        <div className="money-field">
          <label htmlFor="owner-from">{text.from}</label>
          <input className="page-input" id="owner-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </div>
        <div className="money-field">
          <label htmlFor="owner-to">{text.to}</label>
          <input className="page-input" id="owner-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </div>
      </div>
      {!valid && <p className="page-error" role="alert">{text.invalidRange}</p>}
      <LoadNotice copy={copy} loading={lines.loading} failed={lines.failed} empty={lines.data === null} reload={lines.reload} />
      {lines.data && (lines.data.length === 0 ? <p className="page-empty">{text.empty}</p> : (
        <ul className="settings-items movement-list" aria-busy={lines.loading}>
          {lines.data.map((line) => (
            <li className="settings-item movement-row" key={line.movement.id}>
              <div>
                <strong>{line.movement.narrative}</strong>
                <small>{ctx.date(line.movement.movementDate)}</small>
                <small><span className="movement-origin">{text[line.label]}</span></small>
              </div>
              <div className="movement-side"><span className="movement-amount">{ctx.pounds(Math.abs(parsePounds(line.movement.amount)))}</span></div>
            </li>
          ))}
        </ul>
      ))}
    </>
  );
}

export default function BankPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].bank;
  const api = `/api/businesses/${businessId}`;
  const accounts = useLoad<MoneyAccountWithOpening[]>(`${api}/money-accounts`);
  const periods = useLoad<Reconciliation[]>(`${api}/bank/periods`);

  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const pounds = (pence: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "GBP", currencyDisplay: "narrowSymbol" }).format(formatPence(pence) as `${number}`);
  const ctx: Ctx = { api, copy, pounds, date };
  const changed = periods.reload;

  const bankAccounts = (accounts.data ?? []).filter((account) => account.kind === "bank");
  const cashAccounts = (accounts.data ?? []).filter((account) => account.kind === "cash" && account.isActive);
  const ready = accounts.data !== null;

  return (
    <main className="operational-page settings-page">
      <div className="page-shell settings-shell money-shell">
        <section className="page-card" aria-labelledby="bank-title">
          <p className="page-eyebrow">{copy.page.eyebrow}</p>
          <h1 className="page-title" id="bank-title">{copy.page.title}</h1>
          <p className="page-description">{copy.page.description}</p>
          <LoadNotice copy={copy} loading={accounts.loading} failed={accounts.failed} empty={!ready} reload={accounts.reload} />
        </section>

        {ready && (
          <section className="page-card" aria-labelledby="bank-statements-title">
            <h2 id="bank-statements-title">{copy.statements.title}</h2>
            <LoadNotice copy={copy} loading={periods.loading} failed={periods.failed} empty={periods.data === null} reload={periods.reload} />
            {bankAccounts.length === 0
              ? <p className="page-empty">{copy.page.noBankAccounts} <Link className="money-link" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{copy.page.settingsLink}</Link></p>
              : periods.data && <StatementsSection ctx={ctx} bankAccounts={bankAccounts} periods={periods.data} onChanged={changed} importHref={hrefFor(`/business/${businessId}/movements/import`)} />}
          </section>
        )}

        {ready && bankAccounts.length > 0 && (
          <section className="page-card" aria-labelledby="bank-gaps-title">
            <h2 id="bank-gaps-title">{copy.gaps.title}</h2>
            <p className="money-hint">{copy.gaps.help}</p>
            {bankAccounts.map((account) => <AccountGaps key={account.id} ctx={ctx} account={account} onChanged={changed} />)}
          </section>
        )}

        {ready && (
          <section className="page-card" aria-labelledby="bank-cash-title">
            <h2 id="bank-cash-title">{copy.cash.title}</h2>
            <CashSection ctx={ctx} cashAccounts={cashAccounts} />
          </section>
        )}

        <section className="page-card" aria-labelledby="bank-loans-title">
          <h2 id="bank-loans-title">{copy.loans.title}</h2>
          <LoansSection ctx={ctx} />
        </section>

        <section className="page-card" aria-labelledby="bank-rules-title">
          <h2 id="bank-rules-title">{copy.rules.title}</h2>
          <RulesSection ctx={ctx} />
        </section>

        <section className="page-card" aria-labelledby="bank-owner-title">
          <h2 id="bank-owner-title">{copy.owner.title}</h2>
          <OwnerSection ctx={ctx} />
        </section>
      </div>
    </main>
  );
}
