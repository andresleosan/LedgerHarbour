"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { messages } from "@/i18n/config";
import { parsePounds } from "@/modules/accounting/money";
import { IncompleteRow } from "@/modules/experience/ui/IncompleteRow";
import { formatDate, formatDateRange, formatMoney } from "@/ui/format";
import { accountName } from "@/ui/labels/account-name";
import { humanLabel } from "@/ui/labels/human-label";
import {
  AmountInput, Button, ButtonLink, DataTable, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader,
  SegmentedChoice, Select, Textarea, TextInput, focusFirstInvalid, useConfirm, useKeyedSave, useSendKey, useToast,
  type KeyedResult,
} from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";
import { useEntries } from "../reports/EntriesSheet";
import { useBooksGap } from "../reports/useBooksGap";
import type { ViewerAccess } from "../sales/access-rules";
import { kindProblem, lastFullMonth } from "./periods";
import styles from "./ledger.module.css";

type AccountType = "income" | "cost_of_sales" | "expense" | "asset" | "liability" | "equity";
type Category = { key: string; name: string; type: AccountType; isActive: boolean; sortOrder: number };
type BalanceRow = { account: { key: string; name: string; type: AccountType }; openingPence: number; movementPence: number; closingPence: number };
type Balances = { rows: BalanceRow[]; unmappedHeadings: Array<{ id: string; name: string; group: string }> };
type FinancialYear = { id: string; startDate: string; endDate: string; status: string };
type MoneyAccount = { id: string; name: string };
type Errors = Record<string, string | undefined>;
type LockKind = "month" | "gst_period" | "year";
type Copy = typeof messages.en.ledger;

const TYPES: AccountType[] = ["income", "cost_of_sales", "expense", "asset", "liability", "equity"];
// Earnings read as positive numbers, so the sides that hold them are shown the other way round.
const NEGATED: ReadonlySet<AccountType> = new Set(["income", "liability", "equity"]);

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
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

/** The amount typed (the box already holds digits and one point) to whole pence, or null when it is not above zero. */
function toPence(text: string): number | null {
  try {
    const pence = parsePounds(text.trim());
    return pence > 0 && Number.isSafeInteger(pence) ? pence : null;
  } catch {
    return null;
  }
}

/** Moves focus to the first field a failed check marked, once React has drawn the errors. */
function focusAfterRender(form: HTMLFormElement) {
  window.setTimeout(() => focusFirstInvalid(form), 0);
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

/** A closed form that opens itself when it holds an error, so a message is never hidden. */
function Disclosure({ title, forceOpen, children }: { title: string; forceOpen: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (forceOpen) setOpen(true); }, [forceOpen]);
  return (
    <details className="lh-disclosure" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

export function LedgerClient({ businessId, access }: { businessId: string; access: ViewerAccess }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].ledger;
  const books = copy.books;
  const api = `/api/businesses/${businessId}/ledger`;
  const toast = useToast();
  const confirm = useConfirm();
  const { open: openEntries, sheet } = useEntries(businessId, locale);

  const [today] = useState(() => isoDay(new Date()));
  const [lastMonth] = useState(() => lastFullMonth(today));

  const [years, setYears] = useState<FinancialYear[]>([]);
  const [yearId, setYearId] = useState("");
  const [moneyAccounts, setMoneyAccounts] = useState<MoneyAccount[]>([]);
  const [range, setRange] = useState(thisYear);
  const [rangeErrors, setRangeErrors] = useState<Errors>({});
  const [shown, setShown] = useState<{ from: string; to: string } | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [balancesState, setBalancesState] = useState<"loading" | "ready" | "error">("loading");
  const [balancesError, setBalancesError] = useState("");
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const latest = useRef(0);

  const [move, setMove] = useState({ from: "", to: "", amount: "", date: today, explanation: "" });
  const [moveErrors, setMoveErrors] = useState<Errors>({});
  const [offBank, setOffBank] = useState({ account: "", direction: "cost" as "cost" | "income", amount: "", date: today, explanation: "" });
  const [offBankErrors, setOffBankErrors] = useState<Errors>({});
  const [lock, setLock] = useState({ ...lastMonth, kind: "month" as LockKind, reason: books.lock.reasons.month });
  const [lockErrors, setLockErrors] = useState<Errors>({});
  const [unlock, setUnlock] = useState({ ...lastMonth, reason: "" });
  const [unlockErrors, setUnlockErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<string | null>(null);

  const loadBalances = useCallback(async (from: string, to: string) => {
    const ticket = ++latest.current;
    setBalancesState("loading");
    try {
      const response = await fetch(`${api}/trial-balance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      const payload = await response.json() as Balances & { error?: { code?: string } };
      if (ticket !== latest.current) return;
      if (!response.ok) {
        setBalances(null);
        setBalancesError(errorText(response.status, payload.error?.code, copy.errors));
        setBalancesState("error");
        return;
      }
      setBalances({ rows: payload.rows ?? [], unmappedHeadings: payload.unmappedHeadings ?? [] });
      setShown({ from, to });
      setBalancesState("ready");
    } catch {
      if (ticket !== latest.current) return;
      setBalances(null);
      setBalancesError(books.balances.loadError);
      setBalancesState("error");
    }
  }, [api]);

  const loadCategories = useCallback(async () => {
    try {
      const response = await fetch(`${api}/accounts`);
      const payload = await response.json() as { accounts?: Category[]; error?: { code?: string } };
      if (!response.ok || !payload.accounts) { setCategoriesError(errorText(response.status, payload.error?.code, copy.errors)); return; }
      setCategories(payload.accounts.filter((account) => account.isActive && !account.key.startsWith("bank:")).sort((a, b) => a.sortOrder - b.sortOrder).map((account) => ({ ...account, name: accountName(account, locale) })));
      setCategoriesError(null);
    } catch {
      setCategoriesError(copy.errors.generic);
    }
  }, [api, locale]);

  useEffect(() => {
    if (access.canEdit) void loadCategories();
    void (async () => {
      // The year and the bank and cash names only improve the page: when either call fails it still works.
      const [yearsList, accountsList] = await Promise.all([
        fetch(`/api/businesses/${businessId}/financial-years`).then((response) => response.ok ? response.json() as Promise<FinancialYear[]> : []).catch(() => []),
        fetch(`/api/businesses/${businessId}/money-accounts`).then((response) => response.ok ? response.json() as Promise<MoneyAccount[]> : []).catch(() => []),
      ]);
      const sorted = (Array.isArray(yearsList) ? [...yearsList] : []).sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || b.startDate.localeCompare(a.startDate));
      const first = sorted[0];
      const initial = first ? { from: first.startDate, to: first.endDate } : thisYear();
      setYears(sorted);
      setYearId(first?.id ?? "");
      setMoneyAccounts(Array.isArray(accountsList) ? accountsList : []);
      setRange(initial);
      void loadBalances(initial.from, initial.to);
    })();
  }, [businessId, access.canEdit, loadBalances, loadCategories]);

  const shownAmount = (pence: number, type: AccountType) => formatMoney(NEGATED.has(type) && pence !== 0 ? -pence : pence);
  const categoryName = (row: BalanceRow) => row.account.key.startsWith("bank:")
    ? humanLabel("accountKey", row.account.key, locale, { accounts: moneyAccounts })
    : accountName(row.account, locale);
  const yearDates = () => {
    const year = years.find((candidate) => candidate.id === yearId) ?? years[0];
    return year ? { from: year.startDate, to: year.endDate } : thisYear();
  };

  const adjustmentKey = useSendKey(`adjustment:${businessId}`);
  const saveAdjustment = useKeyedSave(adjustmentKey);
  const send = async (name: string, path: string, body: unknown, setErrors: (errors: Errors) => void, success: string, forbidden?: string, save?: ReturnType<typeof useKeyedSave>): Promise<boolean> => {
    setBusy(name);
    setErrors({});
    try {
      const post = async (sent: unknown): Promise<KeyedResult> => {
        const response = await fetch(`${api}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sent) });
        if (response.ok) return { ok: true };
        const payload = await response.json().catch(() => ({})) as { error?: { code?: string; saved?: unknown } };
        return { ok: false, status: response.status, code: payload.error?.code, saved: payload.error?.saved };
      };
      const sent = save ? await save(body as Record<string, unknown>, post, (saved) => {
        const entry = saved as { narrative: string; date: string };
        return `${entry.narrative}, ${formatDate(entry.date, locale)}`;
      }) : { result: await post(body) };
      if ("kept" in sent) return true;
      const { result } = sent;
      if (!result.ok) {
        setErrors({ server: forbidden && result.status === 403 && result.code === "INSUFFICIENT_CAPABILITY" ? forbidden : errorText(result.status, result.code, copy.errors) });
        return false;
      }
      toast.show({ message: success });
      return true;
    } catch {
      setErrors({ server: copy.errors.generic });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const editRange = (patch: Partial<typeof range>) => {
    setRange({ ...range, ...patch });
    setYearId("");
    setRangeErrors({});
  };

  const chooseYear = (id: string) => {
    setYearId(id);
    setRangeErrors({});
    const year = years.find((candidate) => candidate.id === id);
    if (!year) return;
    setRange({ from: year.startDate, to: year.endDate });
    void loadBalances(year.startDate, year.endDate);
  };

  const submitRange = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!range.from || !range.to || range.from > range.to) {
      setRangeErrors({ to: books.dates.invalidRange });
      focusAfterRender(event.currentTarget);
      return;
    }
    void loadBalances(range.from, range.to);
  };

  const checkCommon = (values: { amount: string; date: string; explanation: string }, errors: Errors): number | null => {
    const pence = toPence(values.amount);
    if (pence === null) errors.amount = books.common.amountInvalid;
    if (!values.date) errors.date = books.common.dateInvalid;
    if (!values.explanation.trim()) errors.explanation = books.common.explanationRequired;
    return pence;
  };

  const submitMove = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const errors: Errors = {};
    if (!move.from) errors.from = books.move.fromRequired;
    if (!move.to) errors.to = books.move.toRequired;
    else if (move.from === move.to) errors.to = books.move.sameCategory;
    const amountPence = checkCommon(move, errors);
    if (Object.values(errors).some(Boolean) || amountPence === null) { setMoveErrors(errors); focusAfterRender(form); return; }
    if (await send("move", "adjustments", { kind: "move", date: move.date, fromAccount: move.from, toAccount: move.to, amountPence, explanation: move.explanation.trim() }, setMoveErrors, books.move.success, undefined, saveAdjustment)) {
      adjustmentKey.done();
      setMove({ ...move, amount: "", explanation: "" });
      void loadBalances(range.from, range.to);
    }
  };

  const submitOffBank = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const errors: Errors = {};
    if (!offBank.account) errors.account = books.common.choose;
    const amountPence = checkCommon(offBank, errors);
    if (Object.values(errors).some(Boolean) || amountPence === null) { setOffBankErrors(errors); focusAfterRender(form); return; }
    if (await send("offBank", "adjustments", { kind: "off_bank", date: offBank.date, account: offBank.account, direction: offBank.direction, amountPence, explanation: offBank.explanation.trim() }, setOffBankErrors, books.offBank.success, undefined, saveAdjustment)) {
      adjustmentKey.done();
      setOffBank({ ...offBank, amount: "", explanation: "" });
      void loadBalances(range.from, range.to);
    }
  };

  const checkPeriod = (values: { from: string; to: string; reason: string }, errors: Errors) => {
    if (!values.from) errors.from = books.common.dateInvalid;
    if (!values.to) errors.to = books.common.dateInvalid;
    else if (values.from && values.from > values.to) errors.to = books.dates.invalidRange;
    if (!values.reason.trim()) errors.reason = books.lock.reasonRequired;
  };

  const chooseKind = (kind: LockKind) => {
    const dates = kind === "year" ? yearDates() : kind === "month" ? lastMonth : { from: lock.from, to: lock.to };
    // The proposed reason follows the kind until somebody writes their own.
    const own = !Object.values(books.lock.reasons).includes(lock.reason);
    setLock({ ...lock, ...dates, kind, reason: own ? lock.reason : books.lock.reasons[kind] });
    setLockErrors({});
  };

  const submitLock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const errors: Errors = {};
    checkPeriod(lock, errors);
    if (!errors.from && !errors.to) {
      const problem = kindProblem(lock.kind, lock.from, lock.to);
      if (problem) errors.kind = books.lock[problem];
    }
    if (Object.values(errors).some(Boolean)) { setLockErrors(errors); focusAfterRender(form); return; }
    setLockErrors({});
    const agreed = await confirm({
      title: fill(books.lock.confirmTitle, { from: formatDate(lock.from, locale), to: formatDate(lock.to, locale) }),
      body: books.lock.confirmBody,
      confirmLabel: books.lock.submit,
      cancelLabel: books.lock.cancel,
      tone: "default",
    });
    if (!agreed) return;
    if (await send("lock", "locks", { from: lock.from, to: lock.to, kind: lock.kind, reason: lock.reason.trim() }, setLockErrors, books.lock.success)) setLock({ ...lock, reason: books.lock.reasons[lock.kind] });
  };

  const submitUnlock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const errors: Errors = {};
    checkPeriod(unlock, errors);
    if (Object.values(errors).some(Boolean)) { setUnlockErrors(errors); focusAfterRender(form); return; }
    setUnlockErrors({});
    const agreed = await confirm({
      title: fill(books.unlock.confirmTitle, { from: formatDate(unlock.from, locale), to: formatDate(unlock.to, locale) }),
      body: books.unlock.confirm,
      confirmLabel: books.unlock.submit,
      cancelLabel: books.lock.cancel,
      tone: "default",
    });
    if (!agreed) return;
    if (await send("unlock", "locks/unlock", { from: unlock.from, to: unlock.to, reason: unlock.reason.trim() }, setUnlockErrors, books.unlock.success, books.unlock.forbidden)) setUnlock({ ...unlock, reason: "" });
  };

  const groupsWithRows = TYPES.map((type) => ({ type, rows: (balances?.rows ?? []).filter((row) => row.account.type === type && (row.openingPence !== 0 || row.movementPence !== 0 || row.closingPence !== 0)) })).filter((group) => group.rows.length > 0);
  const unmapped = balances?.unmappedHeadings ?? [];
  const suspense = (balances?.rows ?? []).some((row) => row.account.key === "suspense" && row.closingPence !== 0);
  const booksGap = useBooksGap(businessId, suspense ? shown : null);

  /** An amount that opens the entries behind it: those between the dates, or everything up to the last one. */
  const amountCell = (row: BalanceRow, column: "moved" | "end") => {
    const pence = column === "moved" ? row.movementPence : row.closingPence;
    const { type } = row.account;
    const amount = shownAmount(pence, type);
    if (pence === 0 || !shown) return amount;
    const label = fill(messages[locale].reports.figure.many, { row: categoryName(row), column: books.balances[column], amount });
    return <span className={styles.figure}><Button variant="quiet" aria-label={label} onClick={() => openEntries(categoryName(row), { accounts: [row.account.key], ...(column === "moved" ? { from: shown.from } : {}), to: shown.to, sign: NEGATED.has(type) ? -1 : 1 })}>{amount}</Button></span>;
  };
  type Line = BalanceRow | { total: true; openingPence: number; movementPence: number; closingPence: number };
  /** Two or more categories are added up under them. */
  const withTotal = (rows: BalanceRow[]): Line[] => {
    if (rows.length < 2) return rows;
    const sum = (key: "openingPence" | "movementPence" | "closingPence") => rows.reduce((total, row) => total + row[key], 0);
    return [...rows, { total: true, openingPence: sum("openingPence"), movementPence: sum("movementPence"), closingPence: sum("closingPence") }];
  };

  const categorySelect = (value: string, onChange: (value: string) => void) => (control: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => (
    <Select {...control} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{books.common.choose}</option>
      <CategoryOptions categories={categories} groups={copy.groups} />
    </Select>
  );

  const commonFields = (values: { amount: string; date: string; explanation: string }, errors: Errors, set: (patch: Partial<{ amount: string; date: string; explanation: string }>) => void, clear: (key: string) => void) => (
    <>
      <div className={styles.fields}>
        <Field label={books.common.amount} hint={books.common.amountHint} error={errors.amount}>
          {(control) => <AmountInput {...control} value={values.amount} onValueChange={(amount) => { set({ amount }); clear("amount"); }} />}
        </Field>
        <Field label={books.common.date} error={errors.date}>
          {(control) => <TextInput {...control} type="date" value={values.date} onChange={(event) => { set({ date: event.target.value }); clear("date"); }} />}
        </Field>
      </div>
      <Field label={books.common.explanation} hint={books.common.explanationHint} error={errors.explanation}>
        {(control) => <Textarea {...control} rows={3} value={values.explanation} onChange={(event) => { set({ explanation: event.target.value }); clear("explanation"); }} />}
      </Field>
    </>
  );

  const fixOpen = (errors: Errors) => Object.values(errors).some(Boolean);

  // The first load draws nothing else: the year, the notice and the figures arrive together and nothing jumps.
  if (balancesState === "loading" && !balances) return <div className="lh-page"><PageHeader title={books.title} /><LoadingState label={books.balances.loading} rows={6} /></div>;

  return (
    <div className="lh-page">
      <PageHeader title={books.title} />

      {suspense ? booksGap.status === "loading" ? null : <IncompleteRow gap={booksGap.gap} businessId={businessId} locale={locale} />
        : unmapped.length > 0 ? (
          <p className={`${compact.muted} ${styles.unlinked}`}>{fill(books.unmapped.title, { count: unmapped.length })}{access.canEdit ? <> <Link href={hrefFor(`/business/${businessId}/settings/chart`)}>{books.unmapped.link}</Link></> : null}</p>
        ) : null}

      <section className={compact.stack} id="balances" aria-labelledby="balances-title">
          <h2 className="sr-only" id="balances-title">{books.balances.title}</h2>
          <form onSubmit={submitRange} noValidate>
            <div className={compact.bar}>
              {years.length > 0 && (
                <Field label={books.dates.year}>
                  {(control) => (
                    <Select {...control} value={yearId} onChange={(event) => chooseYear(event.target.value)}>
                      {years.map((year) => <option key={year.id} value={year.id}>{formatDateRange(year.startDate, year.endDate, locale)}</option>)}
                      <option value="">{books.dates.other}</option>
                    </Select>
                  )}
                </Field>
              )}
              {yearId === "" && (
                <>
                  <Field label={books.dates.from} error={rangeErrors.from}>
                    {(control) => <TextInput {...control} type="date" value={range.from} onChange={(event) => editRange({ from: event.target.value })} />}
                  </Field>
                  <Field label={books.dates.to} error={rangeErrors.to}>
                    {(control) => <TextInput {...control} type="date" value={range.to} onChange={(event) => editRange({ to: event.target.value })} />}
                  </Field>
                  <Button type="submit" variant="secondary" busy={balancesState === "loading"}>{books.dates.show}</Button>
                </>
              )}
            </div>
          </form>
          {yearId === "" && shown && balancesState === "ready" && <p className={compact.muted}>{fill(books.balances.range, { from: formatDate(shown.from, locale), to: formatDate(shown.to, locale) })}</p>}
          {balancesState === "ready" && <p className="sr-only" role="status">{books.balances.loaded}</p>}

          {balancesState === "error" && (
            <ErrorState title={books.balances.loadErrorTitle} body={balancesError} retry={{ label: books.fix.retry, onClick: () => void loadBalances(range.from, range.to) }} />
          )}
          {balances && (
            <div className={`${compact.table} ${compact.stack} ${styles.tables} ${balancesState === "loading" ? compact.busy : ""}`} aria-busy={balancesState === "loading" ? true : undefined}>
              {balancesState === "loading" && <LoadingState label={books.balances.loading} rows={0} />}
              {groupsWithRows.length === 0 && balancesState !== "loading" && <EmptyState title={books.balances.emptyTitle} body={books.balances.empty} action={years.length === 0 && access.canEdit ? <ButtonLink variant="primary" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{messages[locale].reports.noYearLink}</ButtonLink> : undefined} />}
              {groupsWithRows.map(({ type, rows }) => (
                <DataTable<Line>
                  compact
                  key={type}
                  caption={copy.groups[type]}
                  rows={withTotal(rows)}
                  rowKey={(row) => "total" in row ? "total" : row.account.key}
                  empty={null}
                  columns={[
                    { key: "category", header: books.balances.category, primary: true, cell: (row) => "total" in row ? <span className={styles.end}>{suspense ? books.balances.totalSoFar : books.balances.total}</span> : categoryName(row) },
                    { key: "start", header: books.balances.start, align: "end", hideOnPhone: (row) => row.openingPence === 0, cell: (row) => <span className={"total" in row ? styles.end : undefined}>{shownAmount(row.openingPence, type)}</span> },
                    { key: "moved", header: books.balances.moved, align: "end", hideOnPhone: (row) => row.openingPence === 0, cell: (row) => "total" in row ? <span className={styles.end}>{shownAmount(row.movementPence, type)}</span> : amountCell(row, "moved") },
                    { key: "end", header: books.balances.end, align: "end", cell: (row) => <span className={styles.end}>{"total" in row ? shownAmount(row.closingPence, type) : amountCell(row, "end")}</span> },
                  ]}
                />
              ))}
            </div>
          )}
      </section>

      {access.canEdit || access.canUnlock ? <section className={`lh-card ${styles.fix}`} id="fix" aria-labelledby="fix-title">
          <h2 className={compact.title} id="fix-title">{books.fix.title}</h2>
          {categoriesError && (
            <Notice tone="error" action={<Button variant="secondary" onClick={() => { setCategoriesError(null); void loadCategories(); }}>{books.fix.retry}</Button>}>{categoriesError}</Notice>
          )}

          {access.canEdit ? <>
          <Disclosure title={books.move.title} forceOpen={fixOpen(moveErrors)}>
            <form className={styles.form} onSubmit={(event) => void submitMove(event)} noValidate>
              <p className="lh-field-hint">{books.move.description}</p>
              <Field label={books.move.from} error={moveErrors.from}>
                {categorySelect(move.from, (from) => { setMove({ ...move, from }); setMoveErrors({ ...moveErrors, from: undefined }); })}
              </Field>
              <Field label={books.move.to} error={moveErrors.to}>
                {categorySelect(move.to, (to) => { setMove({ ...move, to }); setMoveErrors({ ...moveErrors, to: undefined }); })}
              </Field>
              {commonFields(move, moveErrors, (patch) => setMove((current) => ({ ...current, ...patch })), (key) => setMoveErrors((current) => ({ ...current, [key]: undefined })))}
              {moveErrors.server && <Notice tone="error">{moveErrors.server}</Notice>}
              <div className="lh-actions"><Button type="submit" variant="primary" busy={busy === "move"} busyLabel={books.move.saving}>{books.move.submit}</Button></div>
            </form>
          </Disclosure>

          <Disclosure title={books.offBank.title} forceOpen={fixOpen(offBankErrors)}>
            <form className={styles.form} onSubmit={(event) => void submitOffBank(event)} noValidate>
              <p className="lh-field-hint">{books.offBank.description}</p>
              <Field label={books.offBank.category} error={offBankErrors.account}>
                {categorySelect(offBank.account, (account) => { setOffBank({ ...offBank, account }); setOffBankErrors({ ...offBankErrors, account: undefined }); })}
              </Field>
              <SegmentedChoice
                legend={books.offBank.kind}
                name="offbank-direction"
                value={offBank.direction}
                options={[{ value: "cost", label: books.offBank.cost }, { value: "income", label: books.offBank.income }]}
                onChange={(direction) => setOffBank({ ...offBank, direction: direction as "cost" | "income" })}
              />
              {commonFields(offBank, offBankErrors, (patch) => setOffBank((current) => ({ ...current, ...patch })), (key) => setOffBankErrors((current) => ({ ...current, [key]: undefined })))}
              {offBankErrors.server && <Notice tone="error">{offBankErrors.server}</Notice>}
              <div className="lh-actions"><Button type="submit" variant="primary" busy={busy === "offBank"} busyLabel={books.offBank.saving}>{books.offBank.submit}</Button></div>
            </form>
          </Disclosure>

          <Disclosure title={books.lock.title} forceOpen={fixOpen(lockErrors)}>
            <form className={styles.form} onSubmit={(event) => void submitLock(event)} noValidate>
              <p className="lh-field-hint">{books.lock.description}</p>
              <div className={styles.fields}>
                <Field label={books.lock.from} error={lockErrors.from}>
                  {(control) => <TextInput {...control} type="date" value={lock.from} onChange={(event) => { setLock({ ...lock, from: event.target.value }); setLockErrors({ ...lockErrors, from: undefined, kind: undefined }); }} />}
                </Field>
                <Field label={books.lock.to} error={lockErrors.to}>
                  {(control) => <TextInput {...control} type="date" value={lock.to} onChange={(event) => { setLock({ ...lock, to: event.target.value }); setLockErrors({ ...lockErrors, to: undefined, kind: undefined }); }} />}
                </Field>
              </div>
              <Field label={books.lock.kind} error={lockErrors.kind}>
                {(control) => (
                  <Select {...control} value={lock.kind} onChange={(event) => chooseKind(event.target.value as LockKind)}>
                    {(["month", "gst_period", "year"] as const).map((kind) => <option key={kind} value={kind}>{books.lock.kinds[kind]}</option>)}
                  </Select>
                )}
              </Field>
              <Field label={books.lock.reason} error={lockErrors.reason}>
                {(control) => <TextInput {...control} value={lock.reason} onChange={(event) => { setLock({ ...lock, reason: event.target.value }); setLockErrors({ ...lockErrors, reason: undefined }); }} />}
              </Field>
              {lockErrors.server && <Notice tone="error">{lockErrors.server}</Notice>}
              <div className="lh-actions"><Button type="submit" variant="primary" busy={busy === "lock"} busyLabel={books.lock.saving}>{books.lock.submit}</Button></div>
            </form>
          </Disclosure>

          </> : null}

          {access.canUnlock ? <Disclosure title={books.unlock.title} forceOpen={fixOpen(unlockErrors)}>
            <form className={styles.form} onSubmit={(event) => void submitUnlock(event)} noValidate>
              <p className="lh-field-hint">{books.unlock.description}</p>
              <div className={styles.fields}>
                <Field label={books.lock.from} error={unlockErrors.from}>
                  {(control) => <TextInput {...control} type="date" value={unlock.from} onChange={(event) => { setUnlock({ ...unlock, from: event.target.value }); setUnlockErrors({ ...unlockErrors, from: undefined }); }} />}
                </Field>
                <Field label={books.lock.to} error={unlockErrors.to}>
                  {(control) => <TextInput {...control} type="date" value={unlock.to} onChange={(event) => { setUnlock({ ...unlock, to: event.target.value }); setUnlockErrors({ ...unlockErrors, to: undefined }); }} />}
                </Field>
              </div>
              <Field label={books.lock.reason} error={unlockErrors.reason}>
                {(control) => <TextInput {...control} value={unlock.reason} onChange={(event) => { setUnlock({ ...unlock, reason: event.target.value }); setUnlockErrors({ ...unlockErrors, reason: undefined }); }} />}
              </Field>
              {unlockErrors.server && <Notice tone="error">{unlockErrors.server}</Notice>}
              <div className="lh-actions"><Button type="submit" variant="secondary" busy={busy === "unlock"} busyLabel={books.unlock.saving}>{books.unlock.submit}</Button></div>
            </form>
          </Disclosure> : null}
      </section> : null}
      {sheet}
    </div>
  );
}
