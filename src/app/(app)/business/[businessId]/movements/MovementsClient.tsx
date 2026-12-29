"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { formatPence, parsePounds, sumPence } from "@/modules/accounting/money";
import type { FinancialYear, Movement as StoredMovement } from "@/modules/accounting/money-repository";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { Reconciliation } from "@/modules/bank/statement-periods";
import { formatDate, formatMoney, formatMonth } from "@/ui/format";
import { Button, ButtonLink, EmptyState, ErrorState, LoadingState, matchesSearch, Notice, PageHeader, SEARCH_FROM, SearchBox, Sheet, useAddressSearch, useConfirm, useKeyedSave, useSendKey, useToast } from "@/ui/primitives";
import { RowChevron } from "@/ui/RowChevron";
import { UseStandardCategories } from "@/ui/standard-categories/UseStandardCategories";
import { AddAccountButton } from "@/ui/start-books/StartBooks";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { keepLast } from "../_money/last-used";
import styles from "../_money/money.module.css";
import { statementDates } from "./import/import-shared";
import { MovementForm, proposedFor } from "./MovementForm";
import local from "./movements.module.css";
import { SignedAmount, signedText } from "./SignedAmount";
import { FIELD_FOR, PAGE, collectsSale, emptyForm, errorFor, fill, typedPence, usable, defaultDate, type Edit, type Errors, type Form } from "./movements-shared";
import { paysStaff } from "./review/pending-lines-shared";

/** A line of the list; `settles` is what one with no category pays: an invoice, the GST, a loan received. */
type Movement = StoredMovement & { settles?: { source: string; pence: number; items: Array<{ source: string; itemId: string }> } };

const NO_ERRORS: Errors = {};
type Range = { from: string; to: string };
const isDay = (text: string | null): text is string => text !== null && /^\d{4}-\d{2}-\d{2}$/.test(text);
type Focus = { to: "row"; id: string } | { to: "heading" } | { to: "add" };


export function MovementsClient({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const { locale, searchParams } = useUrlLocale();
  const router = useRouter();
  const copy = messages[locale].movements;
  const ui = messages[locale].ui;
  const groupLabels = messages[locale].workbookSettings.groups;
  const toast = useToast();
  const confirm = useConfirm();
  const api = `/api/businesses/${businessId}`;
  /** Without what this address carries (an account, some dates, a search): it says nothing to the other pages. */
  const hrefTo = (path: string, params = "") => withLocale(`/business/${businessId}/${path}`, params, locale);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [year, setYear] = useState<FinancialYear | null>(null);
  const [accounts, setAccounts] = useState<MoneyAccountWithOpening[]>([]);
  const [headings, setHeadings] = useState<AccountHeading[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [errors, setErrors] = useState<{ prefix: string; fields: Errors } | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** The one row that is open. */
  const [open, setOpen] = useState<string | null>(null);
  /** The cash of some takings was deleted: they are still to be cancelled. */
  const [takingsLeft, setTakingsLeft] = useState(false);
  const [filter, setFilter] = useState(() => searchParams.get("account") ?? "");
  /** The dates of a statement that does not match, when the page is opened from it. */
  const [range, setRange] = useState<Range | null>(() => {
    const [from, to] = [searchParams.get("from"), searchParams.get("to")];
    return isDay(from) && isDay(to) && from <= to ? { from, to } : null;
  });
  /** The bank's balance less the app's for that statement; null when it matches or is not known. */
  const [difference, setDifference] = useState<number | null>(null);
  const [unpaidInvoices, setUnpaidInvoices] = useState(false);
  const [visible, setVisible] = useState(PAGE);
  const [query, setQuery] = useAddressSearch();
  const [firstYear, setFirstYear] = useState(false);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef<Focus | null>(null);
  const readOnly = !canEdit || forbidden;

  const load = async (): Promise<string | null> => {
    try {
      const yearsResponse = await fetch(`${api}/financial-years`);
      if (!yearsResponse.ok) throw new Error();
      const years = await yearsResponse.json() as FinancialYear[];
      const open = years.find((item) => item.status === "open") ?? null;
      setFirstYear(years.length === 0);
      let suggested: string | null = null;
      if (open) {
        const yearId = encodeURIComponent(open.id);
        const responses = await Promise.all([fetch(`${api}/money-accounts?yearId=${yearId}`), fetch(`${api}/headings`), fetch(`${api}/movements?yearId=${yearId}`), fetch(`${api}/transfers/suggestion`)]);
        if (responses.some((response) => !response.ok)) throw new Error();
        const [loadedAccounts, loadedHeadings, loadedMovements, loadedSuggestion] = await Promise.all(responses.map((response) => response.json())) as [MoneyAccountWithOpening[], AccountHeading[], Movement[], { headingId: string | null }];
        const active = loadedAccounts.filter((account) => account.isActive);
        suggested = loadedSuggestion.headingId;
        setAccounts(loadedAccounts);
        setHeadings(loadedHeadings);
        setMovements(loadedMovements);
        setSuggestion(suggested);
        setForm((current) => ({
          ...current,
          accountId: active.some((account) => account.id === current.accountId) ? current.accountId : active[0]?.id ?? "",
          toAccountId: active.some((account) => account.id === current.toAccountId) ? current.toAccountId : active.find((account) => account.id !== (current.accountId || active[0]?.id))?.id ?? "",
          date: current.date || defaultDate(open),
        }));
      }
      setYear(open);
      setLoadError(false);
      setLoaded(true);
      return suggested;
    } catch {
      setLoadError(true);
      return null;
    }
  };

  const retry = () => { setLoadError(false); setLoaded(false); void load(); };
  useEffect(() => { void load(); }, [businessId]);

  // The add form does too, on its first question.
  useEffect(() => {
    if (adding) document.querySelector<HTMLElement>('form[data-movement-form="new"] input[type="radio"]')?.focus();
  }, [adding]);

  // Money that came in may be for an invoice already counted as a sale.
  useEffect(() => {
    if (!adding) return undefined;
    let current = true;
    fetch(`${api}/sales/invoices`)
      .then((response) => { if (!response.ok) throw new Error(); return response.json() as Promise<Array<{ outstandingPence: number }>>; })
      .then((invoices) => { if (current) setUnpaidInvoices(invoices.some((invoice) => invoice.outstandingPence > 0)); })
      .catch(() => undefined);
    return () => { current = false; };
  }, [adding, api]);

  // Read again with the movements: correcting one changes the difference.
  useEffect(() => {
    if (!range || !loaded) return undefined;
    let current = true;
    fetch(`${api}/bank/periods`)
      .then((response) => { if (!response.ok) throw new Error(); return response.json() as Promise<Reconciliation[]>; })
      .then((periods) => {
        const found = periods.find(({ period }) => period.moneyAccountId === filter && period.periodStart === range.from && period.periodEnd === range.to);
        if (current) setDifference(found?.differencePence || null);
      })
      .catch(() => { if (current) setDifference(null); });
    return () => { current = false; };
  }, [api, range, filter, loaded, movements]);

  // The edit form takes the keyboard when it opens.
  useEffect(() => {
    if (!edit) return;
    document.querySelector<HTMLElement>('form[data-movement-form="edit"] input[type="radio"]:checked, form[data-movement-form="edit"] select')?.focus();
  }, [edit?.rowId]);

  // After an action the keyboard goes where the owner was, once the buttons are enabled again.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target || busy !== null || edit !== null) return;
    pendingFocus.current = null;
    const found = target.to === "row" ? document.querySelector<HTMLElement>(`[data-row-for="${target.id}"]`)
      : target.to === "add" ? document.querySelector<HTMLElement>("[data-add-movement]") : null;
    (found ?? listHeading.current)?.focus();
  }, [busy, edit, movements]);

  const sendKey = useSendKey(`movement:${businessId}`);
  const keyedSave = useKeyedSave(sendKey);
  const send = async (url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<{ ok: true } | { ok: false; status: number; code?: string; saved?: unknown }> => {
    try {
      const response = await fetch(url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (response.ok) return { ok: true };
      if (response.status === 403) setForbidden(true);
      const payload = await response.json().catch(() => ({})) as { error?: { code?: string; saved?: unknown } };
      return { ok: false, status: response.status, code: payload.error?.code, saved: payload.error?.saved };
    } catch {
      return { ok: false, status: 0 };
    }
  };

  const activeAccounts = accounts.filter((account) => account.isActive);
  const usableHeadings = headings.filter(usable);
  const accountName = (id: string) => accounts.find((account) => account.id === id)?.name ?? "";
  const headingName = (id: string | null) => headings.find((heading) => heading.id === id)?.displayName ?? "";
  const isTakings = (movement: Movement) => movement.sourceRef?.startsWith("takings:") ?? false;
  /** The cash of some takings was called by the app, in English: it is said in the owner's language. */
  const nameOf = (movement: Movement) => (isTakings(movement) ? copy.cashTakings[movement.narrative as keyof typeof copy.cashTakings] : undefined) ?? movement.narrative;
  const signed = (amount: string) => signedText(parsePounds(amount), copy);

  const validate = (target: Form): Errors => {
    const fields: Errors = {};
    if (!target.kind) fields.kind = copy.errors.chooseKind;
    if (!target.accountId) fields.accountId = copy.errors.chooseAccount;
    if (target.kind === "transfer" && !target.toAccountId) fields.toAccountId = copy.errors.chooseAccount;
    if (target.kind === "transfer" && target.toAccountId && target.toAccountId === target.accountId) fields.toAccountId = copy.errors.sameAccount;
    if (year && (!target.date || target.date < year.startDate || target.date > year.endDate)) fields.date = fill(copy.errors.dateOutside, { start: formatDate(year.startDate, locale), end: formatDate(year.endDate, locale) });
    if (typedPence(target.amount) === null) fields.amount = copy.errors.INVALID_AMOUNT;
    if (!target.headingId) fields.headingId = copy.errors.chooseCode;
    const narrative = target.narrative.trim();
    if ((target.kind !== "transfer" && !narrative) || narrative.length > 200) fields.narrative = copy.errors.narrative;
    return fields;
  };

  const submit = async (prefix: "new" | "edit") => {
    const target = prefix === "new" ? form : edit?.form;
    if (!target) return;
    const fields = validate(target);
    if (Object.keys(fields).length > 0) { setErrors({ prefix, fields }); return; }
    const pence = typedPence(target.amount)!;
    const transfer = target.kind === "transfer";
    const body = transfer
      ? { fromAccountId: target.accountId, toAccountId: target.toAccountId, date: target.date, amount: formatPence(pence), headingId: target.headingId, narrative: target.narrative.trim() || copy.origins.transfer }
      : { accountId: target.accountId, date: target.date, narrative: target.narrative.trim(), headingId: target.headingId, amount: formatPence(target.kind === "in" ? pence : -pence) };
    const id = prefix === "edit" ? (transfer ? edit?.transferGroupId : edit?.movementId) : undefined;
    const url = `${api}/${transfer ? "transfers" : "movements"}${id ? `/${id}` : ""}`;
    setBusy(prefix); setErrors(null);
    // A new one carries its key: sent again after a lost answer, it is not entered twice.
    const sent = id ? { result: await send(url, "PATCH", body) } : await keyedSave(body, (keyed) => send(url, "POST", keyed), (saved) => {
      const movement = (saved as { to?: Movement }).to ?? saved as Movement;
      return `${movement.narrative}, ${formatDate(movement.movementDate, locale)}, ${signed(movement.amount)}`;
    });
    const result = "kept" in sent ? { ok: true as const } : sent.result;
    if (!id && result.ok) sendKey.done();
    if (!result.ok) {
      setErrors({ prefix, fields: { [FIELD_FOR[result.code ?? ""] ?? "form"]: errorFor(result.code, copy) } });
      setBusy(null);
      return;
    }
    const suggested = await load();
    if (prefix === "new") {
      if (target.kind === "charges" || target.kind === "drawings") keepLast(businessId, target.kind, target.headingId);
      setForm((current) => ({ ...current, amount: "", ...proposedFor(current.kind, businessId, usableHeadings, copy), ...(current.kind === "transfer" ? { headingId: suggested ?? "" } : {}) }));
      pendingFocus.current = { to: "add" };
      setAdding(false);
      toast.show({ message: transfer ? copy.transferSaved : copy.saved });
    } else {
      pendingFocus.current = { to: "row", id: edit!.rowId };
      setEdit(null);
      setOpen(null);
      toast.show({ message: copy.changesSaved });
    }
    setBusy(null);
  };

  const startEdit = (movement: Movement) => {
    setErrors(null);
    const base = { date: movement.movementDate, headingId: movement.headingId ?? "", narrative: movement.narrative };
    if (movement.transferGroupId) {
      const legs = movements.filter((item) => item.transferGroupId === movement.transferGroupId);
      const from = legs.find((item) => item.amount.startsWith("-")) ?? movement;
      const to = legs.find((item) => !item.amount.startsWith("-")) ?? movement;
      setEdit({ rowId: movement.id, transferGroupId: movement.transferGroupId, form: { ...base, kind: "transfer", accountId: from.moneyAccountId, toAccountId: to.moneyAccountId, amount: to.amount } });
      return;
    }
    const pence = parsePounds(movement.amount);
    setEdit({ rowId: movement.id, movementId: movement.id, form: { ...base, kind: pence > 0 ? "in" : "charges", accountId: movement.moneyAccountId, toAccountId: "", amount: formatPence(Math.abs(pence)) } });
  };

  const cancelEdit = () => {
    if (edit) pendingFocus.current = { to: "row", id: edit.rowId };
    setEdit(null); setOpen(null); setErrors(null);
  };

  /** Whether what a line pays is let go from its row; an invoice's is let go in the invoice. */
  const letGoHere = (source: string) => paysStaff(source, messages[locale].review) || collectsSale(source);

  // A statement line already sorted goes back to «Por revisar», where it gets its new category.
  const recode = async (movement: Movement) => {
    setBusy(movement.id); setRowErrors({});
    // What it paid of a pay run, or of a sale, is owed again. Wages filed as a cost before they paid one wait too: that cost would count beside the run's.
    const paid = movement.settles?.items.filter(({ source }) => letGoHere(source)) ?? [];
    const off = paid.length > 0 ? await send(`${api}/bank/allocations`, "POST", { movementId: movement.id, parts: paid.map((item) => ({ ...item, amountPence: 0 })) }) : null;
    const result = off && (!off.ok || movement.headingId === null) ? off : movement.settles && !off ? await send(`${api}/bank/movements/${movement.id}/kind`, "PATCH", { kind: "ordinary" }) : await send(`${api}/statement-imports/tray/${movement.id}`, "PATCH", { headingId: null });
    if (result.ok) { router.push(hrefTo("movements/review", `line=${encodeURIComponent(movement.id)}`)); return; }
    setRowErrors({ [movement.id]: errorFor(result.code, copy) });
    setBusy(null);
  };

  // LH-081: a transfer one of whose sides came from a bank statement is undone, never deleted: the bank line stays.
  const fromStatement = (movement: Movement) => movement.transferGroupId !== null && movements.some((leg) => leg.transferGroupId === movement.transferGroupId && leg.origin === "statement");

  const remove = async (movement: Movement) => {
    const transfer = movement.transferGroupId !== null;
    const undoing = fromStatement(movement);
    const confirmed = await confirm({
      title: undoing ? copy.undoTransferTitle : transfer ? copy.deleteTransferTitle : copy.deleteTitle,
      body: fill(undoing ? copy.undoTransferBody : transfer ? copy.deleteBodyTransfer : copy.deleteBody, { description: nameOf(movement), amount: signed(movement.amount) }),
      confirmLabel: undoing ? copy.undoTransfer : copy.delete, cancelLabel: copy.cancel, tone: undoing ? "default" : "danger",
    });
    if (!confirmed) return;
    setBusy(movement.id); setRowErrors({});
    const result = await send(transfer ? `${api}/transfers/${movement.transferGroupId}` : `${api}/movements/${movement.id}`, "DELETE");
    if (result.ok) {
      setEdit(null);
      setOpen(null);
      await load();
      pendingFocus.current = { to: "heading" };
      if (isTakings(movement)) setTakingsLeft(true);
      else toast.show({ message: undoing ? copy.transferUndone : transfer ? copy.transferDeleted : copy.deleted });
    } else {
      setRowErrors({ [movement.id]: errorFor(result.code, copy) });
    }
    setBusy(null);
  };

  const balances = accounts
    .filter((account) => account.isActive || movements.some((movement) => movement.moneyAccountId === account.id))
    .map((account) => {
      const amounts = movements.filter((movement) => movement.moneyAccountId === account.id).map((movement) => parsePounds(movement.amount));
      const opening = parsePounds(account.openingBalance ?? "0.00");
      const moneyIn = sumPence(amounts.filter((pence) => pence > 0));
      const moneyOut = sumPence(amounts.filter((pence) => pence < 0));
      return { account, opening, moneyIn, moneyOut: -moneyOut, now: sumPence([opening, moneyIn, moneyOut]) };
    });

  const ready = year !== null && activeAccounts.length > 0;
  const manyAccounts = accounts.length > 1;

  /** Written by the owner: neither a transfer nor the cash of some takings. */
  const isByHand = (movement: Movement) => movement.origin === "manual" && movement.transferGroupId === null && !isTakings(movement);
  const isWaiting = (movement: Movement) => !movement.settles && movement.origin === "statement" && movement.headingId === null && (movement.kind ?? "ordinary") === "ordinary" && movement.transferGroupId === null;
  /** Where the money went, in one or two words. */
  const placeOf = (movement: Movement): string => {
    const kinds = messages[locale].review.kinds;
    if (movement.transferGroupId) return copy.origins.transfer;
    if (movement.kind === "owner_in" || movement.kind === "owner_out") return kinds[movement.kind];
    if (movement.kind === "loan_repayment") return kinds.loan;
    // What the whole line paid says more than the category it may have had before.
    const { settles } = movement;
    if (settles && (movement.headingId === null || Math.abs(settles.pence) === Math.abs(parsePounds(movement.amount)))) {
      if (settles.source === "gst") return kinds.gst;
      if (settles.source === "loan_received") return kinds.loan_in;
      if (settles.source in copy.settled) return copy.settled[settles.source as keyof typeof copy.settled];
      return !settles.source.endsWith("_invoice") ? copy.settles : settles.pence < 0 ? copy.invoicePaid : copy.invoiceCollected;
    }
    return headingName(movement.headingId) || (isWaiting(movement) ? copy.noCategory : "");
  };

  const searching = query.trim() !== "";
  // What each line can be found by, written once and not again at every letter.
  const texts = useMemo(() => (searching ? new Map(movements.map((movement) => [movement.id, [nameOf(movement), placeOf(movement), formatMoney(parsePounds(movement.amount)), formatDate(movement.movementDate, locale)].join(" ")])) : null), [searching, movements, headings, locale]);
  const inRange = [...movements].reverse().filter((movement) => (!filter || movement.moneyAccountId === filter) && (!range || (movement.movementDate >= range.from && movement.movementDate <= range.to)));
  const byHand = range ? inRange.filter(isByHand) : [];
  // Looking for a difference, what was written by hand comes first: it is what a statement may count again.
  const newestFirst = (range ? [...byHand, ...inRange.filter((movement) => !isByHand(movement))] : inRange).filter((movement) => (!texts || matchesSearch(texts.get(movement.id)!, query)));
  const shown = newestFirst.slice(0, visible);

  /** Opens a row, or closes it. */
  const toggle = (movement: Movement) => {
    setRowErrors({});
    setEdit(null); setErrors(null);
    setOpen(open === movement.id ? null : movement.id);
  };

  const renderMovement = (movement: Movement) => {
    const error = rowErrors[movement.id];
    const amount = signed(movement.amount);
    const context = <span className="sr-only"> {nameOf(movement)}, {amount}</span>;
    const waiting = isWaiting(movement);
    const undoable = fromStatement(movement) && !readOnly;
    // The cash of a day's takings is put right with them: here it can only be deleted, which cancelling them asks for.
    const fromTakings = isTakings(movement);
    const editable = movement.origin === "manual" && !undoable && !readOnly && !fromTakings;
    const recodable = movement.origin === "statement" && movement.transferGroupId === null && (movement.headingId !== null || movement.settles?.source === "gst" || movement.settles?.source === "loan_received" || (movement.settles !== undefined && letGoHere(movement.settles.source))) && (movement.kind ?? "ordinary") === "ordinary" && !readOnly;
    const isOpen = open === movement.id;
    const source = movement.origin === "manual" ? copy.byHand : copy.origins[movement.origin];
    // On the closed row only what is out of the ordinary: most lines come from the bank.
    const mark = movement.origin === "statement" ? null : movement.origin === "manual" ? (isByHand(movement) ? copy.byHandShort : null) : source;
    const day = formatDate(movement.movementDate, locale);
    return (
      <li className={local.item} key={movement.id} data-open={isOpen || undefined}>
        <button type="button" className={local.rowButton} data-row-for={movement.id} aria-expanded={isOpen} disabled={busy !== null} onClick={() => toggle(movement)}>
          <span className={local.date}>{day.replace(/ \d{4}$/, "")}<span className="sr-only">{` ${movement.movementDate.slice(0, 4)}`}</span></span>
          <span className={local.what}>{nameOf(movement)}</span>
          <span className={waiting ? `${local.place} ${local.missing}` : local.place}>{placeOf(movement)}</span>
          <span className={local.from}>{manyAccounts && !filter ? <span className={local.accountName}>{accountName(movement.moneyAccountId)}</span> : null}{mark ? <span>{manyAccounts && !filter ? "\u00a0· " : ""}{mark}</span> : null}</span>
          <span className={local.amount}><SignedAmount pence={parsePounds(movement.amount)} copy={copy} /></span>
        </button>
        {isOpen && (
          <div className={local.detail}>
            {edit?.rowId === movement.id ? (
              <MovementForm businessId={businessId} prefix="edit" target={edit.form} update={(patch) => setEdit((current) => current && { ...current, form: { ...current.form, ...patch } })}
                fields={errors?.prefix === "edit" ? errors.fields : NO_ERRORS} busy={busy === "edit"} year={year} accounts={activeAccounts} headings={headings.filter((heading) => usable(heading) || heading.id === edit.form.headingId)}
                groupLabels={groupLabels} suggestion={suggestion} copy={copy} onSubmit={() => void submit("edit")} onCancel={cancelEdit} />
            ) : (
              <>
                <p className={styles.muted}>{[accountName(movement.moneyAccountId), source].join(" · ")}</p>
                {fromTakings && !readOnly && (
                  <>
                    <p className={styles.line}>{copy.errors.MOVEMENT_FROM_TAKINGS}</p>
                    <div className="lh-row-actions">
                      <Button variant="danger" disabled={busy !== null} onClick={() => void remove(movement)}>{copy.delete}{context}</Button>
                      <ButtonLink href={withLocale(`/business/${businessId}/sales`, "tab=takings", locale)}>{copy.openTakings}{context}</ButtonLink>
                    </div>
                  </>
                )}
                {editable && (
                  <div className="lh-row-actions">
                    <Button disabled={busy !== null} onClick={() => startEdit(movement)}>{copy.edit}{context}</Button>
                    <Button variant="quiet" disabled={busy !== null} onClick={() => void remove(movement)}>{copy.delete}{context}</Button>
                  </div>
                )}
                {(undoable || (movement.origin === "invoice" && movement.sourceInvoiceId) || (waiting && !readOnly) || recodable) && (
                  <div className="lh-row-actions">
                    {undoable && <Button disabled={busy !== null} onClick={() => void remove(movement)}>{copy.undoTransfer}{context}</Button>}
                    {movement.origin === "invoice" && movement.sourceInvoiceId && <ButtonLink href={hrefTo(`invoices/${movement.sourceInvoiceId}`)}>{copy.openInvoice}{context}</ButtonLink>}
                    {waiting && !readOnly && <ButtonLink href={hrefTo("movements/review", `line=${encodeURIComponent(movement.id)}`)}>{copy.giveCategory}{context}</ButtonLink>}
                    {recodable && <Button disabled={busy !== null} onClick={() => void recode(movement)}>{copy.changeCategory}{context}</Button>}
                  </div>
                )}
              </>
            )}
            {error && <Notice tone="error">{error}</Notice>}
          </div>
        )}
      </li>
    );
  };

  const groups: { key: string; title: string; items: Movement[] }[] = [];
  for (const movement of shown) {
    const key = range && isByHand(movement) ? "hand" : movement.movementDate.slice(0, 7);
    if (groups.at(-1)?.key !== key) groups.push({ key, title: key === "hand" ? copy.byHand : formatMonth(key, locale), items: [] });
    groups.at(-1)!.items.push(movement);
  }
  const chosen = balances.find(({ account }) => account.id === filter);
  const choose = (id: string) => {
    setFilter(id); setRange(null); setDifference(null); setVisible(PAGE); setOpen(null); setEdit(null);
    const url = new URL(window.location.href);
    for (const name of ["account", "from", "to"]) url.searchParams.delete(name);
    window.history.replaceState(window.history.state, "", url);
  };
  const waiting = readOnly ? 0 : movements.filter(isWaiting).length;
  const bankWords = messages[locale].bank.statements;
  const exact = difference === null ? [] : byHand.filter((movement) => parsePounds(movement.amount) === -difference);
  const importLink = readOnly ? undefined : <ButtonLink variant="primary" href={hrefTo("movements/import")}>{messages[locale].statementImport.link}</ButtonLink>;
  const canStart = !readOnly && (firstYear || year !== null);

  const closeAdd = () => { setAdding(false); setErrors(null); };
  const actions = ready && !readOnly ? (
    <div className={local.headActions}>
      {movements.length > 0 ? importLink : null}
      <Button variant="secondary" data-add-movement="" aria-haspopup="dialog" disabled={busy !== null} onClick={() => { setErrors(null); setAdding(true); }}>{copy.addTitle}</Button>
    </div>
  ) : undefined;

  return (
    <div className="lh-page">
      <PageHeader title={copy.title} actions={actions} />
      {readOnly && <Notice tone="info">{copy.readOnly}</Notice>}
      {loadError ? <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: ui.states.retry, onClick: retry }} />
        : !loaded ? <LoadingState label={ui.states.loadingDefault} />
        : !ready ? (
          canStart ? (
            <EmptyState title={copy.startTitle} body={copy.startBody} action={(
              <div className="lh-actions">
                {importLink}
                <AddAccountButton businessId={businessId} hasYear={year !== null} variant="secondary" label={messages[locale].moneySettings.addAccount} onDone={() => void load()} />
              </div>
            )} />
          ) : <EmptyState title={copy.notReadyTitle} body={copy.notReady} action={<ButtonLink variant="secondary" href={hrefTo("settings/accounts")}>{copy.notReadyLink}</ButtonLink>} />
        ) : (
          <>
            {/* Above the page, so neither the buttons nor the list move. */}
            <Sheet open={!readOnly && adding} onClose={closeAdd} title={copy.addTitle}>
              {adding && (
                <div className={styles.stack}>
                  {usableHeadings.length === 0 && headings.length === 0 ? (
                    <Notice tone="info">
                      <p className={styles.line}>{messages[locale].standardCategories.hint}</p>
                      <div className="lh-actions">
                        <UseStandardCategories businessId={businessId} locale={locale} onDone={() => void load()} />
                        <ButtonLink variant="secondary" href={hrefTo("settings/workbook")}>{messages[locale].standardCategories.workbookLink}</ButtonLink>
                      </div>
                    </Notice>
                  ) : usableHeadings.length === 0 ? (
                    <Notice tone="warning">
                      <p className={styles.line}>{copy.noCodes}</p>
                      <ButtonLink variant="secondary" href={hrefTo("settings/categories")}>{copy.noCodesLink}</ButtonLink>
                    </Notice>
                  ) : (
                    <MovementForm businessId={businessId} prefix="new" target={form} update={(patch) => setForm((current) => ({ ...current, ...patch }))} fields={errors?.prefix === "new" ? errors.fields : NO_ERRORS}
                      busy={busy === "new"} year={year} accounts={activeAccounts} headings={usableHeadings} groupLabels={groupLabels} suggestion={suggestion} copy={copy} onSubmit={() => void submit("new")}
                      uploadHref={hrefTo("upload")} unpaidHref={unpaidInvoices ? hrefTo("sales", "tab=invoices") : undefined} onCancel={closeAdd} />
                  )}
                </div>
              )}
            </Sheet>

            <section className={local.balances} aria-label={copy.balancesTitle}>
              <div className={local.accounts} role="group" aria-label={copy.filterLabel}>
                {balances.length > 1 && (
                  <button type="button" className={local.account} aria-pressed={!filter} onClick={() => choose("")}>
                    <span>{copy.allAccounts}</span><strong>{formatMoney(sumPence(balances.map(({ now }) => now)))}</strong>
                  </button>
                )}
                {balances.map(({ account, now }) => (
                  <button type="button" className={local.account} key={account.id} aria-pressed={filter === account.id} onClick={() => choose(filter === account.id ? "" : account.id)}>
                    <span>{account.name}</span><strong>{formatMoney(now)}</strong>
                  </button>
                ))}
              </div>
              {chosen && (
                <dl className={local.totals}>
                  <div><dt>{copy.opening}</dt><dd>{formatMoney(chosen.opening)}</dd></div>
                  <div><dt>{copy.moneyIn}</dt><dd>{formatMoney(chosen.moneyIn)}</dd></div>
                  <div><dt>{copy.moneyOut}</dt><dd>{formatMoney(chosen.moneyOut)}</dd></div>
                  <div><dt>{copy.balanceNow}</dt><dd>{formatMoney(chosen.now)}</dd></div>
                </dl>
              )}
            </section>

            {waiting > 0 ? <Link className={local.waiting} href={hrefTo("movements/review")}><span>{waiting === 1 ? copy.sortWaitingOne : fill(copy.sortWaiting, { n: waiting })}</span><RowChevron /></Link> : null}
            {range ? (
              <Notice tone="warning" action={<Button variant="secondary" onClick={() => choose("")}>{copy.showAll}</Button>}>
                <p className={styles.line}><strong>{[accountName(filter), statementDates(range.from, range.to, locale)].filter(Boolean).join(" · ")}</strong></p>
                {difference !== null ? <p className={styles.line}>{fill(difference < 0 ? bankWords.appMore : bankWords.appLess, { amount: formatMoney(Math.abs(difference)) })}</p> : null}
                {exact.length === 1 ? <p className={styles.line}>{fill(copy.exactHand, { description: nameOf(exact[0]) })}</p> : difference !== null && byHand.length > 0 ? <p className={styles.line}>{copy.checkHand}</p> : null}
              </Notice>
            ) : null}

            <section aria-labelledby="list-title">
              <div className={styles.stack}>
                {movements.length >= SEARCH_FROM ? <SearchBox label={copy.search} value={query} onChange={(next) => { setQuery(next); setVisible(PAGE); setOpen(null); setEdit(null); }} /> : null}
                <p className="sr-only" role="status">{searching ? fill(newestFirst.length === 1 ? ui.search.foundOne : ui.search.found, { n: newestFirst.length }) : ""}</p>
                <h2 className={`sr-only ${local.focusTarget}`} id="list-title" tabIndex={-1} ref={listHeading}>{copy.listTitle}</h2>
                {takingsLeft ? <Notice tone="warning" action={<ButtonLink href={withLocale(`/business/${businessId}/sales`, "tab=takings", locale)}>{copy.openTakings}</ButtonLink>}>{copy.takingsLeft}</Notice> : null}
                {groups.length > 0 ? groups.map(({ key, title, items }) => (
                  <div className={styles.stackTight} key={key}>
                    <h3 className={local.month}>{title}</h3>
                    <ul className={local.list}>{items.map(renderMovement)}</ul>
                  </div>
                ))
                  : searching ? <EmptyState title={fill(ui.search.none, { q: query.trim() })} body={ui.search.hint} action={<Button variant="secondary" onClick={() => setQuery("")}>{ui.search.clear}</Button>} />
                  : range ? <EmptyState title={statementDates(range.from, range.to, locale)} body={copy.rangeEmpty} action={<Button variant="secondary" onClick={() => choose("")}>{copy.showAll}</Button>} />
                  : filter && movements.length > 0 ? <EmptyState title={copy.emptyFilteredTitle} body={copy.emptyFilteredBody} action={<Button variant="secondary" onClick={() => choose("")}>{copy.showAllAccounts}</Button>} />
                  : <EmptyState title={copy.emptyTitle} body={copy.empty} action={importLink} />}
                {newestFirst.length > shown.length && (
                  <div className={local.moreRow}>
                    <Button variant="secondary" onClick={() => setVisible((current) => current + PAGE)}>{copy.showMore}</Button>
                    <p className={styles.muted}>{fill(copy.showing, { shown: shown.length, total: newestFirst.length })}</p>
                  </div>
                )}
              </div>
            </section>
          </>
        )}
    </div>
  );
}
