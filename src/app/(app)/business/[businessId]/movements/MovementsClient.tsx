"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { formatPence, parsePounds, sumPence } from "@/modules/accounting/money";
import type { FinancialYear, Movement } from "@/modules/accounting/money-repository";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import { formatDate, formatMoney } from "@/ui/format";
import { Badge, Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select, useConfirm, useToast } from "@/ui/primitives";
import { UseStandardCategories } from "@/ui/standard-categories/UseStandardCategories";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "../_money/money.module.css";
import { MovementForm } from "./MovementForm";
import { MovementsTabs } from "./MovementsTabs";
import local from "./movements.module.css";
import { FIELD_FOR, PAGE, emptyForm, errorFor, fill, typedPence, usable, defaultDate, type Edit, type Errors, type Form } from "./movements-shared";

const NO_ERRORS: Errors = {};
type Focus = { to: "edit"; id: string } | { to: "heading" } | { to: "add" };

export function MovementsClient({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const { locale, hrefFor } = useUrlLocale();
  const router = useRouter();
  const copy = messages[locale].movements;
  const ui = messages[locale].ui;
  const groupLabels = messages[locale].workbookSettings.groups;
  const toast = useToast();
  const confirm = useConfirm();
  const api = `/api/businesses/${businessId}`;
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
  const [filter, setFilter] = useState("");
  const [visible, setVisible] = useState(PAGE);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef<Focus | null>(null);
  const readOnly = !canEdit || forbidden;

  const load = async (): Promise<string | null> => {
    try {
      const yearsResponse = await fetch(`${api}/financial-years`);
      if (!yearsResponse.ok) throw new Error();
      const open = (await yearsResponse.json() as FinancialYear[]).find((item) => item.status === "open") ?? null;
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
    const found = target.to === "edit" ? document.querySelector<HTMLElement>(`[data-edit-for="${target.id}"]`)
      : target.to === "add" ? document.querySelector<HTMLElement>('form[data-movement-form="new"] button[type="submit"]') : null;
    (found ?? listHeading.current)?.focus();
  }, [busy, edit, movements]);

  const send = async (url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<{ ok: true } | { ok: false; code?: string }> => {
    try {
      const response = await fetch(url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (response.ok) return { ok: true };
      if (response.status === 403) setForbidden(true);
      const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
      return { ok: false, code: payload.error?.code };
    } catch {
      return { ok: false };
    }
  };

  const activeAccounts = accounts.filter((account) => account.isActive);
  const usableHeadings = headings.filter(usable);
  const accountName = (id: string) => accounts.find((account) => account.id === id)?.name ?? "";
  const headingName = (id: string | null) => headings.find((heading) => heading.id === id)?.displayName ?? "";
  const signed = (amount: string) => {
    const pence = parsePounds(amount);
    return fill(pence < 0 ? copy.amountOut : copy.amountIn, { amount: formatMoney(Math.abs(pence)) });
  };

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
    const result = await send(url, id ? "PATCH" : "POST", body);
    if (!result.ok) {
      setErrors({ prefix, fields: { [FIELD_FOR[result.code ?? ""] ?? "form"]: errorFor(result.code, copy) } });
      setBusy(null);
      return;
    }
    const suggested = await load();
    if (prefix === "new") {
      setForm((current) => ({ ...current, amount: "", narrative: "", headingId: current.kind === "transfer" ? suggested ?? "" : "" }));
      pendingFocus.current = { to: "add" };
      toast.show({ message: transfer ? copy.transferSaved : copy.saved });
    } else {
      pendingFocus.current = { to: "edit", id: edit!.rowId };
      setEdit(null);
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
    const owner = headings.find((heading) => heading.id === movement.headingId)?.group === "equity";
    setEdit({ rowId: movement.id, movementId: movement.id, form: { ...base, kind: pence > 0 ? "in" : owner ? "drawings" : "charges", accountId: movement.moneyAccountId, toAccountId: "", amount: formatPence(Math.abs(pence)) } });
  };

  const cancelEdit = () => {
    if (edit) pendingFocus.current = { to: "edit", id: edit.rowId };
    setEdit(null); setErrors(null);
  };

  // A statement line already sorted goes back to the import tray, where it gets its new category.
  const recode = async (movement: Movement) => {
    setBusy(movement.id); setRowErrors({});
    const result = await send(`${api}/statement-imports/tray/${movement.id}`, "PATCH", { headingId: null });
    if (result.ok) { router.push(hrefFor(`/business/${businessId}/movements/import`)); return; }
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
      body: fill(undoing ? copy.undoTransferBody : transfer ? copy.deleteBodyTransfer : copy.deleteBody, { description: movement.narrative, amount: signed(movement.amount) }),
      confirmLabel: undoing ? copy.undoTransfer : copy.delete, cancelLabel: copy.cancel, tone: undoing ? "default" : "danger",
    });
    if (!confirmed) return;
    setBusy(movement.id); setRowErrors({});
    const result = await send(transfer ? `${api}/transfers/${movement.transferGroupId}` : `${api}/movements/${movement.id}`, "DELETE");
    if (result.ok) {
      await load();
      pendingFocus.current = { to: "heading" };
      toast.show({ message: undoing ? copy.transferUndone : transfer ? copy.transferDeleted : copy.deleted });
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

  const newestFirst = [...movements].reverse().filter((movement) => !filter || movement.moneyAccountId === filter);
  const shown = newestFirst.slice(0, visible);
  const originLabel = (movement: Movement) => movement.origin !== "manual" ? copy.origins[movement.origin] : movement.transferGroupId ? copy.origins.transfer : copy.origins.manual;
  const ready = year !== null && activeAccounts.length > 0;

  const renderMovement = (movement: Movement) => {
    const editing = edit !== null && (edit.movementId === movement.id || (edit.transferGroupId !== undefined && edit.transferGroupId === movement.transferGroupId));
    const errorId = `movement-${movement.id}-error`;
    const error = rowErrors[movement.id];
    const amount = signed(movement.amount);
    const context = <span className="sr-only"> {movement.narrative}, {amount}</span>;
    const waiting = movement.origin === "statement" && movement.headingId === null && (movement.kind ?? "ordinary") === "ordinary";
    const undoable = fromStatement(movement) && !readOnly;
    const manualActions = movement.origin === "manual" && !undoable && !readOnly && !editing;
    const recodable = movement.origin === "statement" && movement.transferGroupId === null && movement.headingId !== null && (movement.kind ?? "ordinary") === "ordinary" && !readOnly;
    return (
      <li className={styles.row} key={movement.id}>
        <div className={styles.rowHead}>
          <strong className={styles.rowTitle}>{movement.narrative}</strong>
          <span className={styles.amount}>{amount}</span>
        </div>
        <p className={styles.rowMeta}>{[formatDate(movement.movementDate, locale), accountName(movement.moneyAccountId), headingName(movement.headingId)].filter(Boolean).join(" · ")}</p>
        <div className={styles.badges}><Badge tone="neutral">{originLabel(movement)}</Badge></div>
        {edit?.rowId === movement.id && (
          <div className={local.editForm}>
            <MovementForm prefix="edit" target={edit.form} update={(patch) => setEdit((current) => current && { ...current, form: { ...current.form, ...patch } })}
              fields={errors?.prefix === "edit" ? errors.fields : NO_ERRORS} busy={busy === "edit"} year={year} accounts={activeAccounts} headings={headings.filter((heading) => usable(heading) || heading.id === edit.form.headingId)}
              groupLabels={groupLabels} suggestion={suggestion} copy={copy} onSubmit={() => void submit("edit")} onCancel={cancelEdit} />
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {(manualActions || undoable || (movement.origin === "invoice" && movement.sourceInvoiceId) || waiting || recodable) && (
          <div className="lh-row-actions">
            {manualActions && (
              <>
                <Button variant="secondary" data-edit-for={movement.id} disabled={busy !== null} aria-describedby={error ? errorId : undefined} onClick={() => startEdit(movement)}>{copy.edit}{context}</Button>
                <Button variant="quiet" disabled={busy !== null} aria-describedby={error ? errorId : undefined} onClick={() => void remove(movement)}>{copy.delete}{context}</Button>
              </>
            )}
            {undoable && <Button variant="quiet" disabled={busy !== null} aria-describedby={error ? errorId : undefined} onClick={() => void remove(movement)}>{copy.undoTransfer}{context}</Button>}
            {movement.origin === "invoice" && movement.sourceInvoiceId && <ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/invoices/${movement.sourceInvoiceId}`)}>{copy.openInvoice}{context}</ButtonLink>}
            {waiting && <ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/movements/review`)}>{copy.giveCategory}{context}</ButtonLink>}
            {recodable && <Button variant="quiet" disabled={busy !== null} aria-describedby={error ? errorId : undefined} onClick={() => void recode(movement)}>{copy.changeCategory}{context}</Button>}
          </div>
        )}
      </li>
    );
  };

  const actions = ready ? (
    <>
      <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/movements/import`)}>{messages[locale].statementImport.link}</ButtonLink>
      <ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/bank`)}>{copy.checkBank}</ButtonLink>
    </>
  ) : undefined;

  return (
    <div className={styles.page}>
      <PageHeader title={copy.title} description={copy.description} actions={actions} />
      <MovementsTabs businessId={businessId} current="movements" />
      {readOnly && <Notice tone="info">{copy.readOnly}</Notice>}
      {loadError ? <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: ui.states.retry, onClick: retry }} />
        : !loaded ? <LoadingState label={ui.states.loadingDefault} />
        : !ready ? (
          <EmptyState title={copy.notReadyTitle} body={copy.notReady} action={<ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{copy.notReadyLink}</ButtonLink>} />
        ) : (
          <>
            {!readOnly && (
              <section className={`lh-card ${styles.narrow}`} aria-labelledby="add-title">
                <div className={styles.stack}>
                  <h2 className={styles.sectionTitle} id="add-title">{copy.addTitle}</h2>
                  {usableHeadings.length === 0 && headings.length === 0 ? (
                    <Notice tone="info">
                      <p className={styles.line}>{messages[locale].standardCategories.hint}</p>
                      <div className="lh-actions">
                        <UseStandardCategories businessId={businessId} locale={locale} onDone={() => void load()} />
                        <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/settings/workbook`)}>{messages[locale].standardCategories.workbookLink}</ButtonLink>
                      </div>
                    </Notice>
                  ) : usableHeadings.length === 0 ? (
                    <Notice tone="warning">
                      <p className={styles.line}>{copy.noCodes}</p>
                      <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/settings/workbook`)}>{copy.noCodesLink}</ButtonLink>
                    </Notice>
                  ) : (
                    <MovementForm prefix="new" target={form} update={(patch) => setForm((current) => ({ ...current, ...patch }))} fields={errors?.prefix === "new" ? errors.fields : NO_ERRORS}
                      busy={busy === "new"} year={year} accounts={activeAccounts} headings={usableHeadings} groupLabels={groupLabels} suggestion={suggestion} copy={copy} onSubmit={() => void submit("new")} />
                  )}
                </div>
              </section>
            )}

            <section className="lh-card" aria-labelledby="balances-title">
              <div className={styles.stack}>
                <h2 className={styles.sectionTitle} id="balances-title">{copy.balancesTitle}</h2>
                <div className={styles.balances}>
                  {balances.map(({ account, opening, moneyIn, moneyOut, now }) => (
                    <article className={styles.balance} key={account.id} aria-labelledby={`balance-${account.id}`}>
                      <h3 className={styles.subTitle} id={`balance-${account.id}`}>{account.name}</h3>
                      <dl className={local.balanceList}>
                        <div><dt>{copy.opening}</dt><dd>{formatMoney(opening)}</dd></div>
                        <div><dt>{copy.moneyIn}</dt><dd>{formatMoney(moneyIn)}</dd></div>
                        <div><dt>{copy.moneyOut}</dt><dd>{formatMoney(moneyOut)}</dd></div>
                        <div><dt>{copy.balanceNow}</dt><dd>{formatMoney(now)}</dd></div>
                      </dl>
                    </article>
                  ))}
                </div>
              </div>
            </section>

            <section className="lh-card" aria-labelledby="list-title">
              <div className={styles.stack}>
                <div className={local.listHead}>
                  <h2 className={`${styles.sectionTitle} ${local.focusTarget}`} id="list-title" tabIndex={-1} ref={listHeading}>{copy.listTitle}</h2>
                  <div className={styles.narrow}>
                    <Field label={copy.filterLabel}>
                      {(control) => (
                        <Select {...control} value={filter} onChange={(event) => { setFilter(event.target.value); setVisible(PAGE); }}>
                          <option value="">{copy.allAccounts}</option>
                          {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                        </Select>
                      )}
                    </Field>
                  </div>
                  {movements.some((movement) => movement.origin !== "manual") && <p className={styles.muted}>{copy.managedElsewhere}</p>}
                </div>
                {shown.length > 0 ? <ul className={styles.rows}>{shown.map(renderMovement)}</ul>
                  : filter && movements.length > 0 ? <EmptyState title={copy.emptyFilteredTitle} body={copy.emptyFilteredBody} action={<Button variant="secondary" onClick={() => { setFilter(""); setVisible(PAGE); }}>{copy.showAllAccounts}</Button>} />
                  : <EmptyState title={copy.emptyTitle} body={copy.empty} />}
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
