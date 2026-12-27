"use client";

import { useEffect, useState } from "react";
import type { KeyboardEvent } from "react";

import { messages } from "@/i18n/config";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import type { FinancialYear, MoneyAccount, MoneyAccountKind } from "@/modules/accounting/money-repository";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { AccountSheet } from "@/modules/workbook/template-profile";
import { formatDateRange, formatMoney } from "@/ui/format";
import { humanLabel } from "@/ui/labels/human-label";
import { AmountInput, Badge, Button, ErrorState, Field, focusFirstInvalid, LoadingState, Notice, PageHeader, SegmentedChoice, Select, TextInput, useConfirm, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { InlineRename } from "../_lib/InlineRename";
import type { PageAccess } from "../_lib/page-access";
import { RowMore } from "../_lib/RowMore";
import s from "../_lib/settings.module.css";

type Copy = typeof messages.en.moneySettings;
type Dates = { startDate: string; endDate: string };
type ErrorPayload = { error?: { code?: string } };
/** `lost`: no answer came back, so it may have been saved. */
type Result<T> = { ok: true; data: T } | { ok: false; message: string; lost?: true };
type RowErrorPlace = "rename" | "opening" | "action";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
const errorFor = (code: string | undefined, copy: Copy) => code && code in copy.errors ? copy.errors[code as keyof Copy["errors"]] : copy.saveError;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const calendarYear = (): Dates => ({ startDate: `${new Date().getFullYear()}-01-01`, endDate: `${new Date().getFullYear()}-12-31` });
const focusInvalid = (formId: string) => requestAnimationFrame(() => { const form = document.getElementById(formId); if (form) focusFirstInvalid(form as HTMLFormElement); });
/** The control may be drawn, or stop being busy, a few frames after it is asked for. */
const focusLater = (id: string, frames = 30): number => requestAnimationFrame(() => {
  const control = document.getElementById(id);
  control?.focus();
  if (frames > 0 && (!control || document.activeElement !== control)) focusLater(id, frames - 1);
});

// The day after the last year ends, one year long.
function nextYearDates(previous: FinancialYear): Dates {
  const start = new Date(`${previous.endDate}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() + 1);
  return { startDate: isoDay(start), endDate: isoDay(new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate() - 1))) };
}

/** LH-080: an account as the list gives it, with the bank and the masked number a statement filled in. */
type ListedAccount = MoneyAccountWithOpening & { bankName?: string | null; accountNumberMasked?: string | null };

export default function AccountsView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].moneySettings;
  const states = messages[locale].ui.states;
  const confirm = useConfirm();
  const toast = useToast();
  const api = `/api/businesses/${businessId}`;
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(access !== null && !access.canEdit);
  const [years, setYears] = useState<FinancialYear[]>([]);
  const [sheets, setSheets] = useState<AccountSheet[] | null>(null);
  const [accounts, setAccounts] = useState<ListedAccount[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [yearForm, setYearForm] = useState<Dates>(calendarYear);
  const [editingYear, setEditingYear] = useState<(Dates & { id: string }) | null>(null);
  const [yearError, setYearError] = useState<{ key: string; message: string } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [opening, setOpening] = useState<{ id: string; amount: string } | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, { place: RowErrorPlace; message: string }>>({});
  const [newAccount, setNewAccount] = useState<{ name: string; kind: MoneyAccountKind; sheetName: string | null }>({ name: "", kind: "bank", sheetName: null });
  const [adding, setAdding] = useState(false);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [addError, setAddError] = useState<{ place: "name" | "action"; message: string } | null>(null);

  const roleName = access ? humanLabel("role", access.role, locale) : null;
  const readOnlyText = roleName ? fill(copy.readOnly, { role: roleName }) : copy.readOnly.replace(/\s*\(\{role\}\)/, "");
  const busyOn = (scope: string, action: string) => busy === `${scope}:${action}`;
  const scopeBusy = (scope: string) => busy?.startsWith(`${scope}:`) ?? false;

  const load = async () => {
    try {
      const [yearsResponse, templateResponse] = await Promise.all([fetch(`${api}/financial-years`), fetch(`${api}/template`)]);
      if (!yearsResponse.ok || !templateResponse.ok) throw new Error();
      const loadedYears = await yearsResponse.json() as FinancialYear[];
      const open = loadedYears.find((year) => year.status === "open");
      const accountsResponse = await fetch(`${api}/money-accounts${open ? `?yearId=${encodeURIComponent(open.id)}` : ""}`);
      if (!accountsResponse.ok) throw new Error();
      const template = await templateResponse.json() as { sheets: AccountSheet[] } | null;
      setYears(loadedYears);
      setSheets(template?.sheets ?? null);
      setAccounts(await accountsResponse.json() as ListedAccount[]);
      const latest = loadedYears[loadedYears.length - 1];
      setYearForm(latest ? nextYearDates(latest) : calendarYear());
      setLoadError(null);
      setLoaded(true);
    } catch {
      setLoadError(copy.loadError);
    }
  };

  useEffect(() => { void load(); }, [businessId]);

  const send = async <T,>(url: string, method: "POST" | "PATCH", body: unknown): Promise<Result<T>> => {
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => ({})) as T & ErrorPayload;
      if (!response.ok) {
        if (response.status === 403) setReadOnly(true);
        return { ok: false, message: errorFor(payload.error?.code, copy) };
      }
      return { ok: true, data: payload };
    } catch {
      return { ok: false, message: messages[locale].ui.common.offline, lost: true };
    }
  };

  const openYear = years.find((year) => year.status === "open");
  const recentFirst = [...years].reverse();
  const currentYear = openYear ?? recentFirst[0];
  const pastYears = recentFirst.filter((year) => year !== currentYear);
  const pounds = (amount: string) => {
    try { return formatMoney(parsePounds(amount)); } catch { return amount; }
  };

  // Every year change reloads everything: the open year decides which opening balances are shown.
  const changeYear = async (scope: string, action: string, request: Promise<Result<FinancialYear>>, done: string) => {
    setBusy(`${scope}:${action}`); setYearError(null);
    const result = await request;
    if (result.ok) {
      setEditingYear(null);
      await load();
      toast.show({ message: done });
      if (action === "dates" && scope !== "new") focusLater(`year-${scope}-change`);
    } else {
      setYearError({ key: scope, message: result.message });
    }
    setBusy(null);
  };

  const submitDates = (key: string, dates: Dates, yearId?: string) => {
    if (!dates.startDate || !dates.endDate || dates.endDate <= dates.startDate) { setYearError({ key, message: copy.errors.INVALID_FINANCIAL_YEAR }); focusInvalid(`year-${key}-dates`); return; }
    const body = { startDate: dates.startDate, endDate: dates.endDate };
    void changeYear(key, "dates", yearId ? send<FinancialYear>(`${api}/financial-years/${yearId}`, "PATCH", body) : send<FinancialYear>(`${api}/financial-years`, "POST", body), yearId ? copy.datesSaved : copy.yearCreated);
  };

  const setStatus = async (year: FinancialYear, status: "open" | "closed") => {
    if (status === "closed" && !(await confirm({ title: copy.confirmCloseTitle, body: copy.confirmClose, confirmLabel: copy.closeYear, cancelLabel: copy.cancel, tone: "default" }))) return;
    void changeYear(year.id, status === "closed" ? "close" : "reopen", send<FinancialYear>(`${api}/financial-years/${year.id}`, "PATCH", { status }), status === "closed" ? copy.yearClosed : copy.yearReopened);
  };

  const renderDates = (key: string, dates: Dates, onChange: (dates: Dates) => void, onCancel?: () => void) => {
    const failed = yearError?.key === key;
    const submitting = busyOn(key, "dates");
    const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
      if (event.key === "Escape" && onCancel) { event.preventDefault(); onCancel(); }
    };
    return (
      <form className={s.rowForm} id={`year-${key}-dates`} noValidate onKeyDown={onKeyDown} onSubmit={(event) => { event.preventDefault(); submitDates(key, dates, onCancel ? key : undefined); }}>
        <div className={s.grid2}>
          <Field label={copy.startDate}>
            {(control) => <TextInput {...control} type="date" required autoFocus={onCancel !== undefined} value={dates.startDate} disabled={submitting} onChange={(event) => onChange({ ...dates, startDate: event.target.value })} />}
          </Field>
          <Field label={copy.endDate} error={failed ? yearError?.message : null}>
            {(control) => <TextInput {...control} type="date" required value={dates.endDate} disabled={submitting} onChange={(event) => onChange({ ...dates, endDate: event.target.value })} />}
          </Field>
        </div>
        <div className="lh-actions">
          <Button variant="primary" type="submit" busy={submitting}>{onCancel ? copy.saveDates : years.length === 0 ? copy.createYear : copy.startNextYear}</Button>
          {onCancel ? <Button onClick={onCancel} disabled={submitting}>{copy.cancel}</Button> : null}
        </div>
      </form>
    );
  };

  const renderYear = (year: FinancialYear) => {
    const editing = editingYear?.id === year.id;
    const failed = yearError?.key === year.id;
    const rowBusy = scopeBusy(year.id);
    const changeId = `year-${year.id}-change`;
    const cancel = () => { setEditingYear(null); setYearError(null); focusLater(changeId); };
    return (
      <li className={`${s.row} ${s.rowInline}`} key={year.id}>
        <div className={s.rowMain}>
          <p className={s.rowTitle}>{formatDateRange(year.startDate, year.endDate, locale)}</p>
          <Badge tone={year.status === "open" ? "positive" : "neutral"}>{year.status === "open" ? copy.open : copy.closed}</Badge>
        </div>
        {!readOnly && !editing ? (
          <div>
            <RowMore
              id={changeId}
              disabled={rowBusy}
              label={fill(copy.moreForYear, { name: formatDateRange(year.startDate, year.endDate, locale) })}
              title={formatDateRange(year.startDate, year.endDate, locale)}
              more={copy.more}
              actions={[
                { label: copy.changeDates, onSelect: () => { setEditingYear({ id: year.id, startDate: year.startDate, endDate: year.endDate }); setYearError(null); } },
                ...(year.status === "open" ? [{ label: copy.closeYear, onSelect: () => void setStatus(year, "closed") }] : []),
                ...(year.status === "closed" && !openYear ? [{ label: copy.reopenYear, onSelect: () => void setStatus(year, "open") }] : []),
              ]}
            />
          </div>
        ) : null}
        {editing ? renderDates(year.id, editingYear, (dates) => setEditingYear({ ...dates, id: year.id }), cancel) : null}
        {failed && !editing ? <div className={s.rowForm}><Notice tone="error">{yearError?.message}</Notice></div> : null}
      </li>
    );
  };

  const setRowError = (id: string, place: RowErrorPlace, message: string) => setRowErrors((current) => ({ ...current, [id]: { place, message } }));
  const clearRowError = (id: string) => setRowErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)));

  const saveAccount = async (account: MoneyAccountWithOpening, change: Record<string, unknown>, action: string, place: RowErrorPlace, done: string) => {
    setBusy(`${account.id}:${action}`); clearRowError(account.id);
    const result = await send<MoneyAccount & { openingBalance?: string }>(`${api}/money-accounts/${account.id}`, "PATCH", change);
    setBusy(null);
    if (!result.ok) { setRowError(account.id, place, result.message); return false; }
    setAccounts((current) => current.map((item) => item.id === result.data.id ? { ...item, ...result.data } : item));
    toast.show({ message: done });
    return true;
  };

  const rename = async (account: MoneyAccountWithOpening, name: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100) { setRowError(account.id, "rename", copy.errors.INVALID_MONEY_ACCOUNT); return; }
    if (trimmed === account.name) { setRenamingId(null); clearRowError(account.id); return; }
    if (await saveAccount(account, { name: trimmed }, "rename", "rename", copy.accountRenamed)) setRenamingId(null);
  };

  const saveOpening = async (account: MoneyAccountWithOpening, amount: string) => {
    if (!openYear) return;
    let pence: number;
    try { pence = parsePounds(amount.trim()); } catch { setRowError(account.id, "opening", copy.errors.INVALID_AMOUNT); focusInvalid(`account-${account.id}-opening`); return; }
    if (await saveAccount(account, { openingBalance: { yearId: openYear.id, amount: formatPence(pence) } }, "opening", "opening", copy.openingSaved)) {
      setOpening(null);
      focusLater(`account-${account.id}-more`);
    }
  };

  const stopUsing = async (account: MoneyAccountWithOpening) => {
    const agreed = await confirm({ title: fill(copy.confirmStopTitle, { name: account.name }), body: fill(copy.confirmStopBody, { name: account.name }), confirmLabel: copy.deactivate, cancelLabel: copy.cancel, tone: "default" });
    if (agreed) await saveAccount(account, { isActive: false }, "active", "action", fill(copy.accountDeactivated, { name: account.name }));
  };

  const useAgain = (account: MoneyAccountWithOpening) => saveAccount(account, { isActive: true }, "active", "action", fill(copy.accountActivated, { name: account.name }));

  const usedSheets = new Set(accounts.filter((account) => account.isActive).map((account) => account.sheetName));
  const freeSheets = (sheets ?? []).filter((sheet) => !usedSheets.has(sheet.name)).map((sheet) => sheet.name);
  // null: not chosen yet, so the first free sheet; "": no sheet for now.
  const chosenSheet = newAccount.sheetName === "" ? "" : newAccount.sheetName !== null && freeSheets.includes(newAccount.sheetName) ? newAccount.sheetName : freeSheets[0] ?? "";

  const addAccount = async () => {
    const name = newAccount.name.trim();
    if (!name || name.length > 100) { setAddError({ place: "name", message: copy.errors.INVALID_MONEY_ACCOUNT }); focusInvalid("account-new"); return; }
    setBusy("new-account:add"); setAddError(null);
    const result = await send<MoneyAccount>(`${api}/money-accounts`, "POST", { name, kind: newAccount.kind, sheetName: chosenSheet || null, locale });
    if (result.ok) {
      setNewAccount({ name: "", kind: newAccount.kind, sheetName: null });
      setAdding(false);
      await load();
      focusLater("account-add");
      toast.show({ message: copy.accountAdded });
    } else {
      setAddError({ place: "action", message: result.message });
      if (result.lost) void load();
    }
    setBusy(null);
  };

  const renderAccount = (account: ListedAccount) => {
    const rowError = rowErrors[account.id];
    const rowBusy = scopeBusy(account.id);
    const renaming = renamingId === account.id;
    const openingOpen = opening?.id === account.id;
    const choosingSheet = sheetId === account.id;
    const moreId = `account-${account.id}-more`;
    const canChooseSheet = sheets !== null && (freeSheets.length > 0 || account.sheetName !== null);
    // A later year begins with what the one before it closed with: only an account with nothing carried is asked.
    const canSetOpening = openYear !== undefined && (openYear === years[0] || account.openingBalance === "0.00") && account.openingBalance !== null;
    const closeEditors = () => { setRenamingId(null); setOpening(null); setSheetId(null); clearRowError(account.id); };
    const cancelOpening = () => { setOpening(null); clearRowError(account.id); focusLater(moreId); };
    const chooseSheet = () => { closeEditors(); setSheetId(account.id); };
    const facts = [
      account.sheetName === null ? copy.kinds[account.kind] : fill(copy.accountLine, { kind: copy.kinds[account.kind], sheet: account.sheetName }),
      account.bankName,
      account.accountNumberMasked,
      openYear && account.openingBalance !== null ? fill(copy.openingLine, { amount: pounds(account.openingBalance) }) : null,
    ];
    return (
      <li className={`${s.row} ${s.rowInline}`} key={account.id}>
        <div className={s.rowMain}>
          <p className={s.rowTitle}>{account.name}</p>
          <p className={s.rowFacts}>{facts.filter(Boolean).map((fact) => <span key={fact}>{fact}</span>)}</p>
          {account.isActive ? null : <Badge tone="neutral">{copy.inactive}</Badge>}
          {!readOnly && !choosingSheet && canChooseSheet && account.isActive && account.sheetName === null ? <Button aria-label={fill(copy.chooseSheetFor, { name: account.name })} disabled={rowBusy} onClick={chooseSheet}>{copy.chooseSheet}</Button> : null}
        </div>
        {!readOnly && !renaming && !openingOpen && !choosingSheet ? (
          <div>
            <RowMore
              id={moreId}
              disabled={rowBusy}
              label={fill(copy.moreFor, { name: account.name })}
              title={account.name}
              more={copy.more}
              actions={[
                { label: copy.rename, onSelect: () => { closeEditors(); setRenamingId(account.id); } },
                ...(canSetOpening ? [{ label: copy.setOpening, onSelect: () => { closeEditors(); setOpening({ id: account.id, amount: account.openingBalance === "0.00" ? "" : account.openingBalance ?? "" }); requestAnimationFrame(() => document.querySelector<HTMLElement>(`#account-${account.id}-opening .lh-amount-input`)?.focus()); } }] : []),
                ...(canChooseSheet && account.sheetName !== null ? [{ label: copy.changeSheet, onSelect: chooseSheet }] : []),
                account.isActive ? { label: copy.deactivate, onSelect: () => void stopUsing(account) } : { label: copy.activate, onSelect: () => void useAgain(account) },
              ]}
            />
          </div>
        ) : null}
        {choosingSheet ? (
          <div className={s.rowForm}>
            <Field label={fill(copy.chooseSheetFor, { name: account.name })} hint={copy.sheetHint}>
              {(control) => (
                // Saved on change; the current sheet and "no sheet" stay in the list, so a wrong pick is undone here.
                <Select {...control} autoFocus value={account.sheetName ?? ""} disabled={rowBusy} onChange={(event) => void saveAccount(account, { sheetName: event.target.value || null }, "sheet", "action", copy.sheetSet)}>
                  <option value="">{copy.sheetNone}</option>
                  {[...new Set([...(account.sheetName === null ? [] : [account.sheetName]), ...freeSheets])].map((name) => <option key={name} value={name}>{name}</option>)}
                </Select>
              )}
            </Field>
            <div className="lh-actions"><Button variant="primary" onClick={() => { setSheetId(null); focusLater(moreId); }}>{copy.done}</Button></div>
          </div>
        ) : null}
        {renaming ? (
          <div className={s.rowForm}>
            <InlineRename
              label={fill(copy.newName, { name: account.name })}
              initial={account.name}
              maxLength={100}
              busy={busyOn(account.id, "rename")}
              error={rowError?.place === "rename" ? rowError.message : null}
              saveLabel={copy.save}
              cancelLabel={copy.cancel}
              triggerId={moreId}
              onSave={(name) => void rename(account, name)}
              onCancel={() => { setRenamingId(null); clearRowError(account.id); }}
            />
          </div>
        ) : null}
        {openingOpen ? (
          <form
            id={`account-${account.id}-opening`}
            className={s.rowForm}
            noValidate
            onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); cancelOpening(); } }}
            onSubmit={(event) => { event.preventDefault(); void saveOpening(account, opening.amount); }}
          >
            <Field label={fill(copy.openingFor, { name: account.name })} hint={copy.openingHint} error={rowError?.place === "opening" ? rowError.message : null}>
              {(control) => (
                <AmountInput
                  {...control}
                  signed
                  signLabels={{ positive: copy.openingSign.positive, negative: copy.openingSign.negative, legend: copy.openingSign.legend }}
                  value={opening.amount}
                  disabled={busyOn(account.id, "opening")}
                  onValueChange={(amount) => setOpening({ id: account.id, amount })}
                />
              )}
            </Field>
            <div className="lh-actions">
              <Button variant="primary" type="submit" busy={busyOn(account.id, "opening")}>{copy.save}</Button>
              <Button onClick={cancelOpening} disabled={busyOn(account.id, "opening")}>{copy.cancel}</Button>
            </div>
          </form>
        ) : null}
        {rowError?.place === "action" ? <div className={s.rowForm}><Notice tone="error">{rowError.message}</Notice></div> : null}
      </li>
    );
  };

  // The first account is the one thing to do here, so its form is already open.
  const addOpen = adding || accounts.length === 0;
  const retry = { label: copy.retry, onClick: () => { setLoadError(null); setLoaded(false); void load(); } };

  return (
    <div className={s.page}>
      <PageHeader title={copy.title} description={copy.description} />
      {readOnly ? <Notice tone="info">{readOnlyText}</Notice> : null}
      {loadError !== null ? <ErrorState title={loadError} body={states.errorBody} retry={retry} /> : null}
      {loadError === null && !loaded ? <LoadingState label={messages[locale].ui.common.loading} /> : null}
      {loadError === null && loaded ? (
        <>
          <section className="lh-card" aria-labelledby="year-title">
            <div className={s.section}>
              <h2 id="year-title">{copy.yearTitle}</h2>
              <p className={s.hint}>{copy.yearHint}</p>
              {currentYear ? <ul className={s.rows}>{renderYear(currentYear)}</ul> : <p className={s.line}>{copy.yearEmpty}</p>}
              {!openYear && !readOnly && !editingYear ? (
                <>
                  {years.length > 0 ? <p className={s.hint}>{copy.nextYearHint}</p> : null}
                  {renderDates("new", yearForm, setYearForm)}
                </>
              ) : null}
              {pastYears.length > 0 ? (
                <details className="lh-disclosure">
                  <summary>{fill(copy.pastYearsCount, { count: pastYears.length })}</summary>
                  <div className={s.disclosureBody}>
                    <ul className={s.rows}>{pastYears.map(renderYear)}</ul>
                  </div>
                </details>
              ) : null}
            </div>
          </section>

          <section className="lh-card" aria-labelledby="accounts-title">
            <div className={s.section}>
              <h2 id="accounts-title">{copy.accountsTitle}</h2>
              {!openYear ? <Notice tone="info">{copy.noOpenYear}</Notice> : null}
              {accounts.length > 0 ? <ul className={s.rows}>{accounts.map(renderAccount)}</ul> : <p className={s.line}>{copy.accountsEmpty}</p>}
              {!readOnly && !addOpen ? <div><Button id="account-add" onClick={() => setAdding(true)}>{copy.addAccount}</Button></div> : null}
              {!readOnly && addOpen ? (
                <form className={s.stack} id="account-new" noValidate onSubmit={(event) => { event.preventDefault(); void addAccount(); }}>
                  <h3 className={s.sectionTitle}>{copy.addTitle}</h3>
                  {sheets !== null && freeSheets.length === 0 ? <Notice tone="info">{copy.noFreeSheet}</Notice> : null}
                  <div className={s.stack}>
                    <Field label={copy.accountName} error={addError?.place === "name" ? addError.message : null}>
                      {(control) => <TextInput {...control} value={newAccount.name} maxLength={100} autoComplete="off" autoFocus={adding} disabled={busyOn("new-account", "add")} onChange={(event) => setNewAccount({ ...newAccount, name: event.target.value })} />}
                    </Field>
                    {sheets !== null ? (
                      <Field label={copy.sheetLabel} hint={copy.sheetHint}>
                        {(control) => (
                          <Select {...control} value={chosenSheet} disabled={busyOn("new-account", "add")} onChange={(event) => setNewAccount({ ...newAccount, sheetName: event.target.value })}>
                            <option value="">{copy.sheetNone}</option>
                            {freeSheets.map((name) => <option key={name} value={name}>{name}</option>)}
                          </Select>
                        )}
                      </Field>
                    ) : null}
                  </div>
                  <SegmentedChoice
                    legend={copy.kindLabel}
                    name="account-new-kind"
                    value={newAccount.kind}
                    options={[{ value: "bank", label: copy.kinds.bank }, { value: "cash", label: copy.kinds.cash }]}
                    onChange={(kind) => setNewAccount({ ...newAccount, kind: kind as MoneyAccountKind })}
                  />
                  {addError?.place === "action" ? <Notice tone="error">{addError.message}</Notice> : null}
                  <div className="lh-actions">
                    <Button variant="primary" type="submit" busy={busyOn("new-account", "add")}>{copy.addAccount}</Button>
                    {accounts.length > 0 ? <Button disabled={busyOn("new-account", "add")} onClick={() => { setAdding(false); setAddError(null); focusLater("account-add"); }}>{copy.cancel}</Button> : null}
                  </div>
                </form>
              ) : null}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
