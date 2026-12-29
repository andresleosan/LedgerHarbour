"use client";

import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import { accountNameIn, STATEMENT_MAX_BYTES, type DateFormat } from "@/modules/accounting/statement-csv";
import type { StatementImportResult, StatementLineError, StatementPreview } from "@/modules/accounting/statement-import-service";
import type { Reconciliation } from "@/modules/bank/statement-periods";
import { Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select, TextInput } from "@/ui/primitives";
import { openFirstYear, useFirstYear } from "@/ui/start-books/StartBooks";
import { formatDateRange, formatMoney } from "@/ui/format";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "../../_money/money.module.css";
import { PendingLines } from "../review/PendingLines";
import { FileStep } from "./FileStep";
import { takeHandedFile } from "./handed-file";
import local from "./import.module.css";
import { columnsFrom, fill, mappingFrom, noColumns, pick, type Columns, type Result } from "./import-shared";
import { PdfStep } from "./PdfStep";
import { PreviewStep } from "./PreviewStep";

/** The list route adds the mask of the number a statement gave the account. */
type ListedAccount = MoneyAccountWithOpening & { accountNumberMasked?: string | null };
type ImportNote = { count: number; rejected: StatementLineError[]; fileAlreadyImported: boolean; /** How the statement stands against the bank; null when it could not be read. */ check: Reconciliation | null; marked?: boolean };
const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
const isCsv = (file: File) => /\.(csv|txt)$/i.test(file.name) || file.type === "text/csv";

export function ImportClient({ businessId, canEdit, readerOn }: { businessId: string; canEdit: boolean; readerOn: boolean }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].statementImport;
  const bankCopy = messages[locale].bank.import;
  const bankWords = messages[locale].bank.statements;
  const movementCopy = messages[locale].movements;
  const ui = messages[locale].ui;
  const api = `/api/businesses/${businessId}`;
  const trayHeading = useRef<HTMLHeadingElement>(null);
  const focusTray = useRef(false);
  const focusPreview = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [year, setYear] = useState<FinancialYear | null>(null);
  /** The business never had a year: the first one opens with one tap. */
  const [firstYear, setFirstYear] = useState(false);
  const [accounts, setAccounts] = useState<ListedAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  /** The name for the first bank account, asked with the file already chosen; null when there is nothing to ask. */
  const [accountName, setAccountName] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [preview, setPreview] = useState<StatementPreview | null>(null);
  const [columns, setColumns] = useState<Columns>(noColumns);
  const [dateFormat, setDateFormat] = useState<DateFormat | "">("");
  const [starts, setStarts] = useState(true);
  const [fileError, setFileError] = useState<string | null>(null);
  const [imported, setImported] = useState<ImportNote | null>(null);
  /** Counts what went in on this visit: the lines left to review are read again each time. */
  const [turn, setTurn] = useState(0);
  const [pdf, setPdf] = useState<File | null>(null);
  const [pdfActive, setPdfActive] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  /** The statements dropped with another one, still to be added. */
  const [left, setLeft] = useState<string[]>([]);
  const readOnly = !canEdit || forbidden;
  // A statement needs only a year, and the first one opens it, as the first account does.
  const opensYear = firstYear && !readOnly;
  const canStart = !readOnly && (year !== null || opensYear);
  const newYear = useFirstYear(businessId, opensYear);

  const send = async (url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<Result> => {
    try {
      const response = await fetch(url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
      if (response.ok) return { ok: true, body: payload };
      if (response.status === 403) setForbidden(true);
      return { ok: false, code: payload.error?.code };
    } catch {
      return { ok: false };
    }
  };

  /** The accounts in use, or null when they could not be read. */
  const load = async (): Promise<ListedAccount[] | null> => {
    try {
      let active: ListedAccount[] = [];
      const yearsResponse = await fetch(`${api}/financial-years`);
      if (!yearsResponse.ok) throw new Error();
      const years = await yearsResponse.json() as FinancialYear[];
      const open = years.find((item) => item.status === "open") ?? null;
      setFirstYear(years.length === 0);
      if (open) {
        const response = await fetch(`${api}/money-accounts?yearId=${encodeURIComponent(open.id)}`);
        if (!response.ok) throw new Error();
        active = (await response.json() as ListedAccount[]).filter((account) => account.isActive);
        setAccounts(active);
        setAccountId((current) => active.some((account) => account.id === current) ? current : (active.find((account) => account.kind === "bank") ?? active[0])?.id ?? "");
      }
      setYear(open);
      setLoadError(false);
      setLoaded(true);
      return active;
    } catch {
      setLoadError(true);
      return null;
    }
  };

  const retry = () => { setLoadError(false); setLoaded(false); void load(); };
  useEffect(() => { void load(); }, [businessId]);

  // One started from «Subir» is here already: its lines need the year too.
  useEffect(() => {
    if (opensYear && pdfActive) void openFirstYear(businessId).then((opened) => { if (opened) void load(); });
  }, [businessId, opensYear, pdfActive]);

  // A CSV taken to «Subir» comes with its owner.
  useEffect(() => {
    const handed = loaded ? takeHandedFile(businessId) : null;
    if (handed && canStart) void chooseFile(handed);
  }, [businessId, loaded]);

  // After the first preview of a file, the keyboard and the screen go to step 2.
  useEffect(() => {
    if (!preview || !focusPreview.current) return;
    focusPreview.current = false;
    const heading = document.getElementById("statement-preview-title");
    heading?.focus();
    heading?.scrollIntoView({ block: "start" });
  }, [preview]);

  // After an import the keyboard goes to the lines it left to review.
  useEffect(() => {
    if (turn === 0 || !focusTray.current) return;
    focusTray.current = false;
    trayHeading.current?.focus();
  }, [turn]);

  const runPreview = async (text: string, target: { accountId: string; columns?: Columns; dateFormat?: DateFormat | "" }) => {
    const mapping = target.columns ? mappingFrom(target.columns) : null;
    const format = target.dateFormat || undefined;
    setBusy("preview"); setFileError(null); setImported(null);
    const result = await send(`${api}/statement-imports/preview`, "POST", { accountId: target.accountId, csv: text, ...(mapping ? { mapping } : {}), ...(format ? { dateFormat: format } : {}) });
    if (result.ok) {
      const body = result.body as StatementPreview;
      setPreview(body);
      setColumns(mapping ? target.columns! : columnsFrom(body.mapping));
      setDateFormat(body.dateFormat ?? format ?? "");
    } else {
      focusPreview.current = false;
      setPreview(null);
      setFileError(pick(copy.fileErrors, result.code, copy.requestError));
    }
    setBusy(null);
  };

  const chooseFile = async (chosen: File, others: string[] = []) => {
    setLeft((current) => [...new Set([...current, ...others])].filter((name) => name !== chosen.name));
    setPreview(null); setColumns(noColumns); setDateFormat(""); setStarts(true); setImported(null); setFileError(null); setFile(null); setAccountName(null); setNameError(null);
    let known: ListedAccount[] | null = accounts;
    if (opensYear && (isPdf(chosen) || isCsv(chosen))) {
      setBusy("year");
      const opened = await openFirstYear(businessId);
      setBusy(null);
      if (!opened) { setFileError(messages[locale].moneySettings.saveError); return; }
      known = await load();
    }
    if (isPdf(chosen)) {
      if (readerOn) setPdf(chosen); else setFileError(copy.pdfOff);
      return;
    }
    if (!isCsv(chosen)) { setFileError(copy.fileErrors.WRONG_TYPE); return; }
    if (known === null) return;
    if (chosen.size > STATEMENT_MAX_BYTES) {
      setFileError(copy.fileErrors.TOO_LARGE);
      return;
    }
    const text = await chosen.text();
    const bank = known.find((account) => account.kind === "bank");
    if (!bank) {
      try { setAccountName(accountNameIn(text)); } catch (error) { setFileError(pick(copy.fileErrors, (error as { code?: string }).code, copy.requestError)); return; }
    }
    setFile({ name: chosen.name, text });
    if (!bank) return;
    focusPreview.current = true;
    await runPreview(text, { accountId: accountId || bank.id });
  };

  /** The first statement names its account, and goes on with it. */
  const addAccount = async () => {
    const name = accountName?.trim();
    if (!file) return;
    if (!name) { setNameError(ui.startBooks.needsName); return; }
    setBusy("account"); setNameError(null);
    const made = await send(`${api}/money-accounts`, "POST", { name, kind: "bank", locale });
    if (!made.ok) {
      setNameError(pick(messages[locale].moneySettings.errors, made.code, messages[locale].moneySettings.saveError));
      setBusy(null);
      return;
    }
    const { id } = made.body as { id: string };
    await load();
    setAccountId(id); setAccountName(null);
    focusPreview.current = true;
    await runPreview(file.text, { accountId: id });
  };

  const changeColumns = (patch: Partial<Columns>) => {
    const next = { ...columns, ...patch };
    setColumns(next);
    if (file && mappingFrom(next)) void runPreview(file.text, { accountId, columns: next, dateFormat });
  };

  const changeAccount = (value: string) => {
    setAccountId(value);
    if (file && value) void runPreview(file.text, { accountId: value, columns: mappingFrom(columns) ? columns : undefined, dateFormat });
  };

  const changeDateFormat = (value: DateFormat | "") => {
    setDateFormat(value);
    if (file && value) void runPreview(file.text, { accountId, columns: mappingFrom(columns) ? columns : undefined, dateFormat: value });
  };

  const asking = !preview ? null
    : !mappingFrom(columns) || !preview.mapping ? copy.blocked.columns
    : preview.needsDateFormat ? copy.blocked.dateFormat
    : null;
  const blocked = preview !== null && (asking !== null || preview.errors.length > 0 || preview.counts.toImport === 0 || preview.alsoIn !== null);

  /** The statement just imported against the bank's own balances; null when it cannot be read. */
  const checkOf = async (periodId: string): Promise<Reconciliation | null> => {
    if (!periodId) return null;
    try {
      const response = await fetch(`${api}/bank/periods`);
      if (!response.ok) return null;
      return (await response.json() as Reconciliation[]).find(({ period }) => period.id === periodId) ?? null;
    } catch {
      return null;
    }
  };

  const markChecked = async (periodId: string) => {
    setBusy("check"); setFileError(null);
    const result = await send(`${api}/bank/periods/${periodId}`, "PATCH", { action: "reconcile" });
    if (result.ok) setImported((current) => current && { ...current, marked: true });
    else setFileError(pick(messages[locale].bank.errors, result.code, messages[locale].bank.page.saveError));
    setBusy(null);
  };

  const runImport = async (inBoth = false) => {
    if (!file || !preview || (blocked && !inBoth) || !year) return;
    const mapping = mappingFrom(columns);
    setBusy("import"); setFileError(null); setImported(null);
    const result = await send(`${api}/statement-imports?locale=${locale}`, "POST", { accountId, csv: file.text, ...(mapping ? { mapping } : {}), ...(dateFormat ? { dateFormat } : {}), ...(inBoth ? { inBoth } : {}), ...(preview.opening && starts ? { setOpening: true } : {}) });
    if (result.ok) {
      const done = result.body as StatementImportResult;
      setImported({ count: done.imported, rejected: done.rejected ?? [], fileAlreadyImported: done.fileAlreadyImported === true, check: await checkOf(done.statementPeriodId) });
      setFile(null); setPreview(null); setColumns(noColumns); setDateFormat("");
      focusTray.current = done.imported > 0;
      setTurn((current) => current + 1);
    } else {
      setFileError(pick(copy.fileErrors, result.code, copy.requestError));
    }
    setBusy(null);
  };

  const ready = year !== null && accounts.length > 0;
  // A PDF needs only an open year: the account can be made from the statement itself.
  const pdfReady = (year !== null || opensYear) && readerOn;
  const reading = busy === "preview";
  const check = imported?.check ?? null;
  const open = check !== null && check.period.status !== "reconciled" && !imported?.marked ? check : null;
  const difference = open?.differencePence ?? 0;
  const checkAction = imported?.marked ? undefined
    : open?.ties ? <Button variant="secondary" busy={busy === "check"} disabled={busy !== null} onClick={() => void markChecked(open.period.id)}>{bankWords.markChecked}</Button>
    : open && difference !== 0 ? <ButtonLink variant="secondary" href={withLocale(`/business/${businessId}/movements`, `account=${encodeURIComponent(open.period.moneyAccountId)}&from=${open.period.periodStart}&to=${open.period.periodEnd}`, locale)}>{bankWords.findDifference}</ButtonLink>
    : <ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/bank`)}>{open ? bankWords.addBalances : copy.checkBank}</ButtonLink>;
  const importedSentences = imported && (
    <>
      <p className={styles.line}>{imported.count === 1 ? copy.importedOne : fill(copy.imported, { count: imported.count })}</p>
      {imported.marked ? <p className={styles.line}>{bankWords.markedChecked}</p>
        : open ? <p className={styles.line}>{open.ties ? copy.matches : difference !== 0 ? fill(difference < 0 ? bankWords.appMore : bankWords.appLess, { amount: formatMoney(Math.abs(difference)) }) : copy.needsBalances}</p> : null}
      {imported.fileAlreadyImported && <p className={styles.line}>{bankCopy.alreadyImported}</p>}
      {imported.rejected.length > 0 && (
        <p className={styles.line}>
          {imported.rejected.length === 1 ? bankCopy.rejectedOne : fill(bankCopy.rejectedMany, { count: imported.rejected.length })}
          {" "}{fill(bankCopy.rejectedLines, { lines: imported.rejected.map((item) => item.line).join(", ") })}
        </p>
      )}
    </>
  );

  return (
    <div className="lh-page">
      <PageHeader title={copy.title} back={{ href: hrefFor(`/business/${businessId}/movements`), label: copy.back }} />
      {readOnly && <Notice tone="info">{copy.readOnly}</Notice>}
      {loadError ? <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: ui.states.retry, onClick: retry }} />
        : !loaded ? <LoadingState label={ui.states.loadingDefault} />
        : !ready && !pdfReady && !canStart ? (
          <EmptyState title={copy.notReadyTitle} body={copy.notReady} action={<ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{copy.notReadyLink}</ButtonLink>} />
        )
        : (
          <>
            {!readOnly && left.length > 0 && <Notice tone="info">{fill(copy.oneAtATime, { names: left.join(", ") })}</Notice>}
            {/* What just went in is said before the box for the next one. */}
            {!readOnly && !pdfActive && imported && !reading && (
              <div className={styles.narrow}><Notice tone={difference !== 0 ? "warning" : "success"} action={checkAction}>{importedSentences}</Notice></div>
            )}
            {!readOnly && !pdfActive && (
              <FileStep copy={copy} pdf={pdfReady} chosen={file?.name ?? null} disabled={busy !== null || pdf !== null} onFile={(chosen, others) => void chooseFile(chosen, others)}>
                {opensYear && newYear && <p className={styles.muted}>{fill(ui.startBooks.withYear, { range: formatDateRange(newYear.startDate, newYear.endDate, locale) })}</p>}
                {fileError && <Notice tone="error">{fileError}</Notice>}
                {file && accountName !== null && (
                  <form className={styles.rowForm} noValidate onSubmit={(event) => { event.preventDefault(); void addAccount(); }}>
                    <p className={styles.line}>{copy.nameAccount}</p>
                    <Field label={messages[locale].statementPdf.newAccountName} hint={ui.startBooks.nameHint} error={nameError}>
                      {(control) => <TextInput {...control} maxLength={100} autoComplete="off" enterKeyHint="next" autoFocus value={accountName} disabled={busy !== null} onChange={(event) => { setAccountName(event.target.value); setNameError(null); }} />}
                    </Field>
                    <div className="lh-actions"><Button type="submit" variant="primary" busy={busy === "account"}>{messages[locale].capture.common.continue}</Button></div>
                  </form>
                )}
                {file && accountName === null && accounts.length > 1 && (
                  <Field label={copy.account}>
                    {(control) => (
                      <Select {...control} value={accountId} disabled={busy !== null} onChange={(event) => changeAccount(event.target.value)}>
                        <option value="">{copy.chooseAccount}</option>
                        {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                      </Select>
                    )}
                  </Field>
                )}
                {reading ? <Notice tone="info">{copy.reading}</Notice> : null}
              </FileStep>
            )}

            {!readOnly && pdfReady && (
              <PdfStep api={api} locale={locale} copy={messages[locale].statementPdf} chosen={pdf} disabled={busy !== null} reviewHref={hrefFor(`/business/${businessId}/movements/review`)}
                accounts={accounts.filter((account) => account.kind === "bank").map((account) => ({ id: account.id, name: account.name, number: account.accountNumberMasked ?? "" }))}
                onTaken={() => setPdf(null)} onActive={setPdfActive} onChanged={async (went) => {
                  await load();
                  if (!went) return;
                  // The button went with the proposal. Who is on something else stays there.
                  focusTray.current = document.activeElement === null || document.activeElement === document.body;
                  setTurn((current) => current + 1);
                }} />
            )}

            {!readOnly && preview?.alsoIn && file && (
              <Notice tone="warning" title={fill(copy.alsoIn.title, { account: preview.alsoIn.name })} action={(
                <div className="lh-actions">
                  <Button variant="primary" disabled={busy !== null} onClick={() => changeAccount(preview.alsoIn!.id)}>{fill(copy.alsoIn.change, { account: preview.alsoIn.name })}</Button>
                  <Button variant="quiet" disabled={busy !== null} onClick={() => void runImport(true)}>{copy.alsoIn.both}</Button>
                </div>
              )}>{copy.alsoIn.body}</Notice>
            )}

            {!readOnly && preview && file && (
              <PreviewStep preview={preview} columns={columns} dateFormat={dateFormat} busy={busy !== null} asking={asking} year={year} yearHref={hrefFor(`/business/${businessId}/settings/accounts`)} movementsHref={hrefFor(`/business/${businessId}/movements`)} starts={starts} locale={locale} copy={copy} movementCopy={movementCopy} bankCopy={bankCopy}
                onColumns={changeColumns} onDateFormat={changeDateFormat} onStarts={setStarts} onImport={() => void runImport()} onOtherFile={() => document.getElementById("statement-file")?.click()} />
            )}

            {turn > 0 ? (
              <section className={styles.stackTight} aria-labelledby="statement-tray-title">
                <h2 className={`${styles.sectionTitle} ${local.focusTarget}`} id="statement-tray-title" tabIndex={-1} ref={trayHeading}>{copy.trayTitle}</h2>
                <PendingLines key={turn} businessId={businessId} locale={locale} />
              </section>
            ) : !preview && !pdfActive && <div><ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/movements/review`)}>{copy.toReview}</ButtonLink></div>}
          </>
        )}
    </div>
  );
}
