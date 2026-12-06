"use client";

import Link from "next/link";
import { use, useEffect, useRef, useState, type FormEvent } from "react";

import { messages } from "@/i18n/config";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "./ledger.module.css";

type AccountType = "income" | "cost_of_sales" | "expense" | "asset" | "liability" | "equity";
type Category = { key: string; name: string; type: AccountType; isActive: boolean; sortOrder: number };
type BalanceRow = { account: { key: string; name: string; type: AccountType }; openingPence: number; movementPence: number; closingPence: number };
type Balances = { rows: BalanceRow[]; unmappedHeadings: Array<{ id: string; name: string; group: string }> };
type Message = { kind: "ok" | "error"; text: string } | null;
type Copy = typeof messages.en.ledger;

const TYPES: AccountType[] = ["income", "cost_of_sales", "expense", "asset", "liability", "equity"];
// Earnings read as positive numbers, so the sides that hold them are shown the other way round.
const NEGATED: ReadonlySet<AccountType> = new Set(["income", "liability", "equity"]);

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? values[key] : match);
const isoDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const thisYear = () => ({ from: `${new Date().getFullYear()}-01-01`, to: `${new Date().getFullYear()}-12-31` });

function errorText(status: number, code: string | undefined, copy: Copy["errors"]): string {
  if (status === 401 || code === "IDENTITY_REQUIRED") return copy.signedOut;
  switch (code) {
    case "INSUFFICIENT_CAPABILITY": return copy.noPermission;
    case "ACCESS_DENIED":
    case "NOT_FOUND": return copy.notFound;
    case "INACTIVE_BUSINESS": return copy.inactive;
    case "INVALID_REQUEST":
    case "UNBALANCED":
    case "EMPTY_ENTRY":
    case "UNKNOWN_ACCOUNT": return copy.invalid;
    case "CONFLICT": return copy.conflict;
    case "PERIOD_LOCKED": return copy.periodLocked;
    default: return copy.generic;
  }
}

/** Pounds typed by the person ("45.50" or "45,50") to whole pence, or null when it is not a positive amount. */
function toPence(text: string): number | null {
  try {
    const pence = parsePounds(text.trim().replace(/^(\d+),(\d{1,2})$/, "$1.$2"));
    return pence > 0 && Number.isSafeInteger(pence) ? pence : null;
  } catch {
    return null;
  }
}

function MessageLine({ message }: { message: Message }) {
  return (
    <>
      <p className="page-feedback" role="status" aria-live="polite">{message?.kind === "ok" ? message.text : ""}</p>
      {message?.kind === "error" && <p className="page-error" role="alert">{message.text}</p>}
    </>
  );
}

function CategoryOptions({ categories, groups }: { categories: Category[]; groups: Copy["groups"] }) {
  return (
    <>
      {TYPES.map((type) => {
        const inType = categories.filter((category) => category.type === type);
        return inType.length === 0 ? null : <optgroup key={type} label={groups[type]}>{inType.map((category) => <option key={category.key} value={category.key}>{category.name}</option>)}</optgroup>;
      })}
    </>
  );
}

export default function LedgerPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].ledger;
  const books = copy.books;
  const api = `/api/businesses/${businessId}/ledger`;

  const [range, setRange] = useState(thisYear);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [balancesState, setBalancesState] = useState<"loading" | "ready" | "error">("loading");
  const [balancesMessage, setBalancesMessage] = useState<Message>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const latest = useRef(0);

  const [move, setMove] = useState({ from: "", to: "", amount: "", date: isoDay(new Date()), explanation: "" });
  const [moveMessage, setMoveMessage] = useState<Message>(null);
  const [offBank, setOffBank] = useState({ account: "", direction: "cost" as "cost" | "income", amount: "", date: isoDay(new Date()), explanation: "" });
  const [offBankMessage, setOffBankMessage] = useState<Message>(null);
  const [lock, setLock] = useState({ ...thisYear(), kind: "month" as "month" | "gst_period" | "year", reason: "" });
  const [lockMessage, setLockMessage] = useState<Message>(null);
  const [unlock, setUnlock] = useState({ ...thisYear(), reason: "" });
  const [unlockMessage, setUnlockMessage] = useState<Message>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadBalances = async (from: string, to: string) => {
    const ticket = ++latest.current;
    setBalancesState("loading");
    setBalancesMessage(null);
    try {
      const response = await fetch(`${api}/trial-balance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      const payload = await response.json() as Balances & { error?: { code?: string } };
      if (ticket !== latest.current) return;
      if (!response.ok) { setBalancesState("error"); setBalancesMessage({ kind: "error", text: errorText(response.status, payload.error?.code, copy.errors) }); return; }
      setBalances({ rows: payload.rows ?? [], unmappedHeadings: payload.unmappedHeadings ?? [] });
      setBalancesState("ready");
      setBalancesMessage({ kind: "ok", text: books.balances.loaded });
    } catch {
      if (ticket !== latest.current) return;
      setBalancesState("error");
      setBalancesMessage({ kind: "error", text: books.balances.loadError });
    }
  };

  useEffect(() => {
    void loadBalances(range.from, range.to);
    void (async () => {
      try {
        const response = await fetch(`${api}/accounts`);
        const payload = await response.json() as { accounts?: Category[]; error?: { code?: string } };
        if (!response.ok || !payload.accounts) { setCategoriesError(errorText(response.status, payload.error?.code, copy.errors)); return; }
        setCategories(payload.accounts.filter((account) => account.isActive && !account.key.startsWith("bank:")).sort((a, b) => a.sortOrder - b.sortOrder));
        setCategoriesError(null);
      } catch {
        setCategoriesError(copy.errors.generic);
      }
    })();
  }, [businessId]);

  const pounds = (pence: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "GBP", currencyDisplay: "narrowSymbol" }).format(formatPence(pence) as `${number}`);
  const shown = (pence: number, type: AccountType) => pounds(NEGATED.has(type) && pence !== 0 ? -pence : pence);
  const day = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

  const send = async (name: string, path: string, body: unknown, setMessage: (message: Message) => void, success: string, forbidden?: string): Promise<boolean> => {
    setBusy(name);
    setMessage(null);
    try {
      const response = await fetch(`${api}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
        setMessage({ kind: "error", text: forbidden && response.status === 403 && payload.error?.code === "INSUFFICIENT_CAPABILITY" ? forbidden : errorText(response.status, payload.error?.code, copy.errors) });
        return false;
      }
      setMessage({ kind: "ok", text: success });
      return true;
    } catch {
      setMessage({ kind: "error", text: copy.errors.generic });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const submitRange = (event: FormEvent) => {
    event.preventDefault();
    if (!range.from || !range.to || range.from > range.to) { setBalancesMessage({ kind: "error", text: books.dates.invalidRange }); return; }
    void loadBalances(range.from, range.to);
  };

  const checkCommon = (values: { amount: string; date: string; explanation: string }, setMessage: (message: Message) => void): number | null => {
    const pence = toPence(values.amount);
    const problem = pence === null ? books.common.amountInvalid : !values.date ? books.common.dateInvalid : !values.explanation.trim() ? books.common.explanationRequired : null;
    if (problem) { setMessage({ kind: "error", text: problem }); return null; }
    return pence;
  };

  const submitMove = async (event: FormEvent) => {
    event.preventDefault();
    if (!move.from || !move.to) { setMoveMessage({ kind: "error", text: books.common.choose }); return; }
    if (move.from === move.to) { setMoveMessage({ kind: "error", text: books.move.sameCategory }); return; }
    const amountPence = checkCommon(move, setMoveMessage);
    if (amountPence === null) return;
    if (await send("move", "adjustments", { kind: "move", date: move.date, fromAccount: move.from, toAccount: move.to, amountPence, explanation: move.explanation.trim() }, setMoveMessage, books.move.success)) {
      setMove({ ...move, amount: "", explanation: "" });
      void loadBalances(range.from, range.to);
    }
  };

  const submitOffBank = async (event: FormEvent) => {
    event.preventDefault();
    if (!offBank.account) { setOffBankMessage({ kind: "error", text: books.common.choose }); return; }
    const amountPence = checkCommon(offBank, setOffBankMessage);
    if (amountPence === null) return;
    if (await send("offBank", "adjustments", { kind: "off_bank", date: offBank.date, account: offBank.account, direction: offBank.direction, amountPence, explanation: offBank.explanation.trim() }, setOffBankMessage, books.offBank.success)) {
      setOffBank({ ...offBank, amount: "", explanation: "" });
      void loadBalances(range.from, range.to);
    }
  };

  const checkPeriod = (values: { from: string; to: string; reason: string }, setMessage: (message: Message) => void): boolean => {
    const problem = !values.from || !values.to || values.from > values.to ? books.dates.invalidRange : !values.reason.trim() ? books.lock.reasonRequired : null;
    if (problem) setMessage({ kind: "error", text: problem });
    return problem === null;
  };

  const submitLock = async (event: FormEvent) => {
    event.preventDefault();
    if (!checkPeriod(lock, setLockMessage)) return;
    if (await send("lock", "locks", { from: lock.from, to: lock.to, kind: lock.kind, reason: lock.reason.trim() }, setLockMessage, books.lock.success)) setLock({ ...lock, reason: "" });
  };

  const submitUnlock = async (event: FormEvent) => {
    event.preventDefault();
    if (!checkPeriod(unlock, setUnlockMessage)) return;
    if (!window.confirm(books.unlock.confirm)) return;
    if (await send("unlock", "locks/unlock", { from: unlock.from, to: unlock.to, reason: unlock.reason.trim() }, setUnlockMessage, books.unlock.success, books.unlock.forbidden)) setUnlock({ ...unlock, reason: "" });
  };

  const groupsWithRows = TYPES.map((type) => ({ type, rows: (balances?.rows ?? []).filter((row) => row.account.type === type && (row.openingPence !== 0 || row.movementPence !== 0 || row.closingPence !== 0)) })).filter((group) => group.rows.length > 0);
  const unmapped = balances?.unmappedHeadings ?? [];
  const working = busy !== null;

  const categorySelect = (id: string, value: string, onChange: (value: string) => void) => (
    <select className="page-input" id={id} value={value} onChange={(event) => onChange(event.target.value)} disabled={working}>
      <option value="">{books.common.choose}</option>
      <CategoryOptions categories={categories} groups={copy.groups} />
    </select>
  );

  const commonFields = (prefix: string, values: { amount: string; date: string; explanation: string }, set: (patch: Partial<{ amount: string; date: string; explanation: string }>) => void) => (
    <>
      <div className="money-dates">
        <div className="money-field">
          <label htmlFor={`${prefix}-amount`}>{books.common.amount}</label>
          <input className="page-input" id={`${prefix}-amount`} inputMode="decimal" autoComplete="off" value={values.amount} aria-describedby={`${prefix}-amount-hint`} onChange={(event) => set({ amount: event.target.value })} disabled={working} />
          <span className="money-hint" id={`${prefix}-amount-hint`}>{books.common.amountHint}</span>
        </div>
        <div className="money-field">
          <label htmlFor={`${prefix}-date`}>{books.common.date}</label>
          <input className="page-input" id={`${prefix}-date`} type="date" value={values.date} onChange={(event) => set({ date: event.target.value })} disabled={working} />
        </div>
      </div>
      <div className="money-field">
        <label htmlFor={`${prefix}-explanation`}>{books.common.explanation}</label>
        <textarea className="page-textarea" id={`${prefix}-explanation`} rows={3} value={values.explanation} aria-describedby={`${prefix}-explanation-hint`} onChange={(event) => set({ explanation: event.target.value })} disabled={working} />
        <span className="money-hint" id={`${prefix}-explanation-hint`}>{books.common.explanationHint}</span>
      </div>
    </>
  );

  return (
    <main className="operational-page settings-page">
      <div className="page-shell settings-shell money-shell">
        <Link className="page-back" href={hrefFor(`/business/${businessId}/invoices`)}>{books.brand} / {books.title}</Link>

        <section className="page-card" aria-labelledby="books-title">
          <p className="page-eyebrow">{books.eyebrow}</p>
          <h1 className="page-title" id="books-title">{books.title}</h1>
          <p className="page-description">{books.description}</p>
          {unmapped.length > 0 && (
            <div className={styles.notice} role="region" aria-labelledby="unmapped-title">
              <h2 id="unmapped-title">{books.unmapped.title}</h2>
              <ul>{unmapped.map((heading) => <li key={heading.id}>{heading.name}</li>)}</ul>
              <p>{books.unmapped.hint}</p>
              <Link className="money-link" href={hrefFor(`/business/${businessId}/settings/chart`)}>{books.unmapped.link}</Link>
            </div>
          )}
        </section>

        <section className="page-card" aria-labelledby="balances-title">
          <h2 id="balances-title">{books.balances.title}</h2>
          <form className="money-form" onSubmit={submitRange} noValidate>
            <fieldset className="money-field">
              <legend className="sr-only">{books.dates.legend}</legend>
              <div className="money-dates">
                <div className="money-field">
                  <label htmlFor="balances-from">{books.dates.from}</label>
                  <input className="page-input" id="balances-from" type="date" value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} />
                </div>
                <div className="money-field">
                  <label htmlFor="balances-to">{books.dates.to}</label>
                  <input className="page-input" id="balances-to" type="date" value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} />
                </div>
              </div>
            </fieldset>
            <div className="page-actions"><button className="primary-button" type="submit" disabled={balancesState === "loading"}>{books.dates.show}</button></div>
          </form>
          <p className="page-feedback" role="status" aria-live="polite">{balancesState === "loading" ? books.balances.loading : balancesMessage?.kind === "ok" ? balancesMessage.text : ""}</p>
          {balancesMessage?.kind === "error" && <p className="page-error" role="alert">{balancesMessage.text}</p>}
          {balancesState === "ready" && groupsWithRows.length === 0 && <p className="page-empty">{books.balances.empty}</p>}
          {balancesState === "ready" && groupsWithRows.map(({ type, rows }) => (
            <div className={styles.tableWrap} key={type}>
              <table className={styles.table}>
                <caption>{fill(books.balances.caption, { from: day(range.from), to: day(range.to) })} — {copy.groups[type]}</caption>
                <thead><tr><th scope="col">{books.balances.category}</th><th scope="col">{books.balances.start}</th><th scope="col">{books.balances.moved}</th><th scope="col">{books.balances.end}</th></tr></thead>
                <tbody>{rows.map((row) => <tr key={row.account.key}><th scope="row">{row.account.name}</th><td>{shown(row.openingPence, type)}</td><td>{shown(row.movementPence, type)}</td><td>{shown(row.closingPence, type)}</td></tr>)}</tbody>
              </table>
            </div>
          ))}
        </section>

        {categoriesError && <p className="page-error" role="alert">{categoriesError}</p>}

        <section className="page-card" aria-labelledby="move-title">
          <h2 id="move-title">{books.move.title}</h2>
          <p className="money-hint">{books.move.description}</p>
          <form className={`money-form ${styles.form}`} onSubmit={(event) => void submitMove(event)} noValidate>
            <div className="money-field"><label htmlFor="move-from">{books.move.from}</label>{categorySelect("move-from", move.from, (value) => setMove({ ...move, from: value }))}</div>
            <div className="money-field"><label htmlFor="move-to">{books.move.to}</label>{categorySelect("move-to", move.to, (value) => setMove({ ...move, to: value }))}</div>
            {commonFields("move", move, (patch) => setMove({ ...move, ...patch }))}
            <div className="page-actions"><button className="primary-button" type="submit" disabled={working}>{busy === "move" ? books.move.saving : books.move.submit}</button></div>
            <MessageLine message={moveMessage} />
          </form>
        </section>

        <section className="page-card" aria-labelledby="offbank-title">
          <h2 id="offbank-title">{books.offBank.title}</h2>
          <p className="money-hint">{books.offBank.description}</p>
          <form className={`money-form ${styles.form}`} onSubmit={(event) => void submitOffBank(event)} noValidate>
            <div className="money-field"><label htmlFor="offbank-account">{books.offBank.category}</label>{categorySelect("offbank-account", offBank.account, (value) => setOffBank({ ...offBank, account: value }))}</div>
            <fieldset className="money-kind movement-kinds">
              <legend>{books.offBank.kind}</legend>
              <div>
                <label><input type="radio" name="offbank-direction" value="cost" checked={offBank.direction === "cost"} onChange={() => setOffBank({ ...offBank, direction: "cost" })} disabled={working} />{books.offBank.cost}</label>
                <label><input type="radio" name="offbank-direction" value="income" checked={offBank.direction === "income"} onChange={() => setOffBank({ ...offBank, direction: "income" })} disabled={working} />{books.offBank.income}</label>
              </div>
            </fieldset>
            {commonFields("offbank", offBank, (patch) => setOffBank({ ...offBank, ...patch }))}
            <div className="page-actions"><button className="primary-button" type="submit" disabled={working}>{busy === "offBank" ? books.offBank.saving : books.offBank.submit}</button></div>
            <MessageLine message={offBankMessage} />
          </form>
        </section>

        <section className="page-card" aria-labelledby="lock-title">
          <h2 id="lock-title">{books.lock.title}</h2>
          <p className="money-hint">{books.lock.description}</p>
          <form className={`money-form ${styles.form}`} onSubmit={(event) => void submitLock(event)} noValidate>
            <div className="money-dates">
              <div className="money-field"><label htmlFor="lock-from">{books.lock.from}</label><input className="page-input" id="lock-from" type="date" value={lock.from} onChange={(event) => setLock({ ...lock, from: event.target.value })} disabled={working} /></div>
              <div className="money-field"><label htmlFor="lock-to">{books.lock.to}</label><input className="page-input" id="lock-to" type="date" value={lock.to} onChange={(event) => setLock({ ...lock, to: event.target.value })} disabled={working} /></div>
            </div>
            <div className="money-field">
              <label htmlFor="lock-kind">{books.lock.kind}</label>
              <select className="page-input" id="lock-kind" value={lock.kind} onChange={(event) => setLock({ ...lock, kind: event.target.value as typeof lock.kind })} disabled={working}>
                {(["month", "gst_period", "year"] as const).map((kind) => <option key={kind} value={kind}>{books.lock.kinds[kind]}</option>)}
              </select>
            </div>
            <div className="money-field"><label htmlFor="lock-reason">{books.lock.reason}</label><input className="page-input" id="lock-reason" value={lock.reason} onChange={(event) => setLock({ ...lock, reason: event.target.value })} disabled={working} /></div>
            <div className="page-actions"><button className="primary-button" type="submit" disabled={working}>{busy === "lock" ? books.lock.saving : books.lock.submit}</button></div>
            <MessageLine message={lockMessage} />
          </form>
        </section>

        <section className="page-card" aria-labelledby="unlock-title">
          <h2 id="unlock-title">{books.unlock.title}</h2>
          <p className="money-hint">{books.unlock.description}</p>
          <form className={`money-form ${styles.form}`} onSubmit={(event) => void submitUnlock(event)} noValidate>
            <div className="money-dates">
              <div className="money-field"><label htmlFor="unlock-from">{books.lock.from}</label><input className="page-input" id="unlock-from" type="date" value={unlock.from} onChange={(event) => setUnlock({ ...unlock, from: event.target.value })} disabled={working} /></div>
              <div className="money-field"><label htmlFor="unlock-to">{books.lock.to}</label><input className="page-input" id="unlock-to" type="date" value={unlock.to} onChange={(event) => setUnlock({ ...unlock, to: event.target.value })} disabled={working} /></div>
            </div>
            <div className="money-field"><label htmlFor="unlock-reason">{books.lock.reason}</label><input className="page-input" id="unlock-reason" value={unlock.reason} onChange={(event) => setUnlock({ ...unlock, reason: event.target.value })} disabled={working} /></div>
            <div className="page-actions"><button className="secondary-button" type="submit" disabled={working}>{busy === "unlock" ? books.unlock.saving : books.unlock.submit}</button></div>
            <MessageLine message={unlockMessage} />
          </form>
        </section>
      </div>
    </main>
  );
}
