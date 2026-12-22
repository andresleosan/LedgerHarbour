"use client";

import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { parsePounds } from "@/modules/accounting/money";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import { STATEMENT_MAX_BYTES, type DateFormat } from "@/modules/accounting/statement-csv";
import type { StatementImportResult, StatementLineError, StatementPreview, TrayMovement } from "@/modules/accounting/statement-import-service";
import { formatMoney } from "@/ui/format";
import { Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select, useConfirm, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "../../_money/money.module.css";
import local from "./import.module.css";
import { PAGE, columnsFrom, fill, mappingFrom, noColumns, pick, type Columns, type Result, type RowError } from "./import-shared";
import { PdfStep } from "./PdfStep";
import { PreviewStep } from "./PreviewStep";
import { TrayStep } from "./TrayStep";

type Focus = { to: "heading" } | { to: "row"; index: number } | { to: "error" };
type ImportNote = { count: number; rejected: StatementLineError[]; fileAlreadyImported: boolean };
/** How often the list looks again while the reader is classifying some of its lines (LH-082). */
const CLASSIFYING_POLL_MS = 5_000;
/** How long it also does so after a statement went in by itself: its lines reach the reader a moment later. */
const CLASSIFYING_START_MS = 60_000;
const FIELD_CODES = new Set(["chooseCode", "HEADING_NOT_FOUND", "HEADING_NOT_USABLE"]);

export function ImportClient({ businessId, canEdit, readerOn }: { businessId: string; canEdit: boolean; readerOn: boolean }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].statementImport;
  const bankCopy = messages[locale].bank.import;
  const movementCopy = messages[locale].movements;
  const ui = messages[locale].ui;
  const groupLabels = messages[locale].workbookSettings.groups;
  const toast = useToast();
  const confirm = useConfirm();
  const api = `/api/businesses/${businessId}`;
  const fileInput = useRef<HTMLInputElement>(null);
  const trayHeading = useRef<HTMLHeadingElement>(null);
  const trayList = useRef<HTMLUListElement>(null);
  const pendingFocus = useRef<Focus | null>(null);
  // The lines whose category the owner chose by hand: a reload keeps those choices (a confirmed PDF reloads the tray).
  const picked = useRef(new Set<string>());
  const trayTurn = useRef(0);
  const focusPreview = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [year, setYear] = useState<FinancialYear | null>(null);
  const [accounts, setAccounts] = useState<MoneyAccountWithOpening[]>([]);
  const [headings, setHeadings] = useState<AccountHeading[]>([]);
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<StatementPreview | null>(null);
  const [columns, setColumns] = useState<Columns>(noColumns);
  const [dateFormat, setDateFormat] = useState<DateFormat | "">("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [imported, setImported] = useState<ImportNote | null>(null);
  const [tray, setTray] = useState<TrayMovement[]>([]);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, RowError>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [visible, setVisible] = useState(PAGE);
  const readOnly = !canEdit || forbidden;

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

  const loadTray = async (yearId: string) => {
    const turn = ++trayTurn.current;
    const response = await fetch(`${api}/statement-imports/tray?yearId=${encodeURIComponent(yearId)}`);
    if (!response.ok) throw new Error();
    const rows = await response.json() as TrayMovement[];
    // A later load (a save's own reload, say) has the newer list.
    if (turn !== trayTurn.current) return;
    setTray(rows);
    picked.current = new Set(rows.map((row) => row.id).filter((id) => picked.current.has(id)));
    // The other lines take the server's suggestion again, which a save can change.
    setChoices((current) => Object.fromEntries(rows.map((row) => [row.id, picked.current.has(row.id) ? current[row.id] ?? "" : row.suggestedHeadingId ?? ""])));
  };

  const load = async () => {
    try {
      const yearsResponse = await fetch(`${api}/financial-years`);
      if (!yearsResponse.ok) throw new Error();
      const open = (await yearsResponse.json() as FinancialYear[]).find((item) => item.status === "open") ?? null;
      if (open) {
        const responses = await Promise.all([fetch(`${api}/money-accounts?yearId=${encodeURIComponent(open.id)}`), fetch(`${api}/headings`)]);
        if (responses.some((response) => !response.ok)) throw new Error();
        const [loadedAccounts, loadedHeadings] = await Promise.all(responses.map((response) => response.json())) as [MoneyAccountWithOpening[], AccountHeading[]];
        const active = loadedAccounts.filter((account) => account.isActive);
        setAccounts(active);
        setHeadings(loadedHeadings);
        setAccountId((current) => active.some((account) => account.id === current) ? current : active[0]?.id ?? "");
        await loadTray(open.id);
      }
      setYear(open);
      setLoadError(false);
      setLoaded(true);
    } catch {
      setLoadError(true);
    }
  };

  const retry = () => { setLoadError(false); setLoaded(false); void load(); };
  useEffect(() => { void load(); }, [businessId]);

  // LH-082: while the reader classifies some lines by itself, the list looks again now and then, but never under the owner's
  // hands: not during an action, nor with a category chosen and not saved, nor with the keyboard in the list.
  const classifying = starting || tray.some((row) => row.classifying);
  useEffect(() => {
    if (!starting) return;
    const timer = window.setTimeout(() => setStarting(false), CLASSIFYING_START_MS);
    return () => window.clearTimeout(timer);
  }, [starting]);
  useEffect(() => {
    if (!classifying || busy !== null || !year) return;
    const timer = window.setInterval(() => {
      if (picked.current.size > 0 || trayList.current?.contains(document.activeElement)) return;
      void loadTray(year.id).catch(() => undefined);
    }, CLASSIFYING_POLL_MS);
    return () => window.clearInterval(timer);
  }, [classifying, busy, year]);

  // After the first preview of a file, the keyboard and the screen go to step 2.
  useEffect(() => {
    if (!preview || !focusPreview.current) return;
    focusPreview.current = false;
    const heading = document.getElementById("statement-preview-title");
    heading?.focus();
    heading?.scrollIntoView({ block: "start" });
  }, [preview]);

  // After an action the keyboard goes where the owner was, once the controls are enabled again.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target || busy !== null) return;
    pendingFocus.current = null;
    const selects = trayList.current?.querySelectorAll<HTMLElement>("select");
    const found = target.to === "row" ? selects?.[Math.min(target.index, (selects?.length ?? 1) - 1)]
      : target.to === "error" ? trayList.current?.querySelector<HTMLElement>('[aria-invalid="true"]') : null;
    (found ?? trayHeading.current)?.focus();
  }, [busy, tray, rowErrors]);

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

  const chooseFile = async (chosen: File | undefined) => {
    if (fileInput.current) fileInput.current.value = "";
    if (!chosen) return;
    setPreview(null); setColumns(noColumns); setDateFormat("");
    if (chosen.size > STATEMENT_MAX_BYTES) {
      setFile(null);
      setFileError(copy.fileErrors.TOO_LARGE);
      return;
    }
    const text = await chosen.text();
    setFile({ name: chosen.name, text });
    focusPreview.current = true;
    await runPreview(text, { accountId });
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

  const blocked = !preview ? null
    : !mappingFrom(columns) || !preview.mapping ? copy.blocked.columns
    : preview.needsDateFormat ? copy.blocked.dateFormat
    : preview.errors.length > 0 ? copy.blocked.errors
    : preview.counts.toImport === 0 ? copy.blocked.nothing
    : null;

  const runImport = async () => {
    if (!file || !preview || blocked || !year) return;
    const mapping = mappingFrom(columns);
    setBusy("import"); setFileError(null); setImported(null);
    const result = await send(`${api}/statement-imports`, "POST", { accountId, csv: file.text, ...(mapping ? { mapping } : {}), ...(dateFormat ? { dateFormat } : {}) });
    if (result.ok) {
      const done = result.body as StatementImportResult;
      setImported({ count: done.imported, rejected: done.rejected ?? [], fileAlreadyImported: done.fileAlreadyImported === true });
      setFile(null); setPreview(null); setColumns(noColumns); setDateFormat("");
      await loadTray(year.id).catch(() => setLoadError(true));
      pendingFocus.current = { to: "heading" };
    } else {
      setFileError(pick(copy.fileErrors, result.code, copy.requestError));
    }
    setBusy(null);
  };

  const rowError = (code: string | undefined): RowError => ({ on: code && FIELD_CODES.has(code) ? "field" : "row", text: pick(copy.trayErrors, code, copy.saveError) });

  const saveCategory = async (row: TrayMovement, headingId: string): Promise<boolean> => {
    if (!headingId) { setRowErrors((current) => ({ ...current, [row.id]: rowError("chooseCode") })); return false; }
    const result = await send(`${api}/statement-imports/tray/${row.id}`, "PATCH", { headingId });
    if (!result.ok) setRowErrors((current) => ({ ...current, [row.id]: rowError(result.code) }));
    return result.ok;
  };

  const trayAction = async (key: string, action: () => Promise<string | null>, afterIndex?: number) => {
    if (!year) return;
    setBusy(key); setRowErrors({});
    const message = await action();
    await loadTray(year.id).catch(() => setLoadError(true));
    if (message) {
      toast.show({ message });
      pendingFocus.current = afterIndex === undefined ? { to: "heading" } : { to: "row", index: afterIndex };
    } else {
      pendingFocus.current = { to: "error" };
    }
    setBusy(null);
  };

  const saveOne = (row: TrayMovement) => trayAction(row.id, async () => (await saveCategory(row, choices[row.id] ?? "")) ? copy.codeSaved : null, tray.findIndex((item) => item.id === row.id));
  const saveAllSuggested = () => trayAction("all", async () => {
    let saved = 0;
    for (const row of tray) if (row.suggestedHeadingId && await saveCategory(row, row.suggestedHeadingId)) saved++;
    return fill(copy.allSaved, { count: saved });
  });
  const remove = async (row: TrayMovement) => {
    const amount = fill(parsePounds(row.amount) < 0 ? movementCopy.amountOut : movementCopy.amountIn, { amount: formatMoney(Math.abs(parsePounds(row.amount))) });
    const confirmed = await confirm({ title: copy.deleteTitle, body: fill(copy.deleteBody, { description: row.narrative, amount }), confirmLabel: copy.delete, cancelLabel: movementCopy.cancel, tone: "danger" });
    if (!confirmed) return;
    await trayAction(row.id, async () => {
      const result = await send(`${api}/statement-imports/tray/${row.id}`, "DELETE");
      if (!result.ok) setRowErrors({ [row.id]: rowError(result.code) });
      return result.ok ? copy.deleted : null;
    }, tray.findIndex((item) => item.id === row.id));
  };

  const ready = year !== null && accounts.length > 0;
  // A PDF needs only an open year: the account can be made from the statement itself.
  const pdfReady = year !== null && readerOn;
  const offered = headings.filter((heading) => heading.isActive && heading.blockedReason === null);
  const reading = busy === "preview";
  const importedSentences = imported && (
    <>
      <p className={styles.line}>{fill(copy.imported, { count: imported.count })}</p>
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
    <div className={styles.page}>
      <PageHeader title={copy.title} description={copy.description} back={{ href: hrefFor(`/business/${businessId}/movements`), label: copy.back }} />
      {readOnly && <Notice tone="info">{copy.readOnly}</Notice>}
      {loadError ? <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: ui.states.retry, onClick: retry }} />
        : !loaded ? <LoadingState label={ui.states.loadingDefault} />
        : !ready && !pdfReady ? <EmptyState title={copy.notReadyTitle} body={copy.notReady} action={<ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{copy.notReadyLink}</ButtonLink>} />
        : (
          <>
            {!readOnly && pdfReady && (
              <PdfStep api={api} locale={locale} copy={messages[locale].statementPdf} disabled={busy !== null} reviewHref={hrefFor(`/business/${businessId}/movements/review`)}
                accounts={accounts.filter((account) => account.kind === "bank").map((account) => ({ id: account.id, name: account.name }))} onChanged={async (byReader) => { if (byReader) setStarting(true); await load(); }} />
            )}

            {!readOnly && ready && (
              <section className={`lh-card ${styles.narrow}`} aria-labelledby="statement-file-title">
                <div className={styles.stack}>
                  <h2 className={styles.sectionTitle} id="statement-file-title">{copy.stepFile}</h2>
                  <Field label={copy.account}>
                    {(control) => (
                      <Select {...control} value={accountId} disabled={busy !== null} onChange={(event) => changeAccount(event.target.value)}>
                        <option value="">{copy.chooseAccount}</option>
                        {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                      </Select>
                    )}
                  </Field>
                  <div className={local.fileRow}>
                    <label className="lh-field-label" htmlFor="statement-file">{copy.fileLabel}</label>
                    <p className={styles.muted} id="statement-file-help">{copy.fileHelp}</p>
                    <input ref={fileInput} hidden id="statement-file" type="file" accept=".csv,text/csv" disabled={busy !== null || !accountId} onChange={(event) => void chooseFile(event.target.files?.[0])} />
                    <Button variant="secondary" aria-describedby="statement-file-help" disabled={busy !== null || !accountId} onClick={() => fileInput.current?.click()}>{copy.chooseFile}</Button>
                    {file && <p className={styles.muted}>{fill(copy.fileChosen, { name: file.name })}</p>}
                  </div>
                  {fileError && <Notice tone="error">{fileError}</Notice>}
                  {reading ? <Notice tone="info">{copy.reading}</Notice>
                    : imported ? (
                      <Notice tone="success" action={<ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/bank`)}>{copy.checkBank}</ButtonLink>}>{importedSentences}</Notice>
                    ) : preview ? <Notice tone="info">{copy.ready}</Notice> : null}
                </div>
              </section>
            )}

            {!readOnly && preview && file && (
              <PreviewStep preview={preview} columns={columns} dateFormat={dateFormat} busy={busy !== null} blocked={blocked} locale={locale} copy={copy} movementCopy={movementCopy} bankCopy={bankCopy}
                onColumns={changeColumns} onDateFormat={changeDateFormat} onImport={() => void runImport()} />
            )}

            <TrayStep tray={tray} shown={tray.slice(0, visible)} choices={choices} rowErrors={rowErrors} busy={busy} readOnly={readOnly} headings={offered} groupLabels={groupLabels} locale={locale} copy={copy} movementCopy={movementCopy}
              headingRef={trayHeading} listRef={trayList} onChoose={(rowId, headingId) => { picked.current.add(rowId); setChoices((current) => ({ ...current, [rowId]: headingId })); }}
              onSave={(row) => void saveOne(row)} onDelete={(row) => void remove(row)} onSaveAll={() => void saveAllSuggested()} onShowMore={() => setVisible((current) => current + PAGE)} />
          </>
        )}
    </div>
  );
}
