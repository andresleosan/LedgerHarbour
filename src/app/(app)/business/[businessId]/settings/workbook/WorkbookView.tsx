"use client";

import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";
import type { HeadingRenameQuestion, HeadingRenames } from "@/modules/accounting/heading-match";
import { isStandardHeading } from "@/modules/accounting/standard-heading";
import type { AccountSheet, TemplateDefect } from "@/modules/workbook/template-profile";
import { formatDate } from "@/ui/format";
import { humanLabel } from "@/ui/labels/human-label";
import { Badge, Button, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select, useConfirm, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { InlineRename } from "../_lib/InlineRename";
import type { PageAccess } from "../_lib/page-access";
import s from "../_lib/settings.module.css";

type Copy = typeof messages.en.workbookSettings;
type Template = { fileName: string; uploadedAt: string; sheets: AccountSheet[]; defects: TemplateDefect[] };
type ImportCounts = { inserted: number; updated: number; unchanged: number; missing: number };
type HeadingChange = { displayName?: string; isActive?: boolean };
type ErrorPayload = { error?: { code?: string } };
type RowErrorPlace = "rename" | "action";

const ACCEPTED_FILES = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const GROUPS: HeadingGroup[] = ["income", "cost_of_sales", "expenses", "assets", "liabilities", "equity"];

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
const plural = (forms: { one: string; other: string }, count: number) => count === 1 ? forms.one : forms.other;
const safeRows = (sheet: AccountSheet) => sheet.safeLastRow - sheet.firstDataRow + 1;

function uploadErrorFor(status: number, code: string | undefined, copy: Copy): string {
  if (status === 413 || code === "TOO_LARGE") return copy.tooLargeError;
  if (status === 415 || code === "NOT_A_WORKBOOK" || code === "EMPTY_TEMPLATE") return copy.notWorkbookError;
  if (code === "NO_ACCOUNT_SHEET" || code === "UNRECOGNISED_LAYOUT" || code === "INVALID_HEADINGS") return copy.notTemplateError;
  if (code === "INSUFFICIENT_CAPABILITY") return copy.accessError;
  if (code === "INACTIVE_BUSINESS") return copy.inactiveError;
  return copy.uploadError;
}

function headingErrorFor(code: string | undefined, copy: Copy): string {
  if (code === "INVALID_HEADING" || code === "INVALID_HEADING_REQUEST") return copy.invalidNameError;
  if (code === "HEADING_BLOCKED") return copy.blockedError;
  if (code === "HEADING_NOT_FOUND") return copy.notFoundError;
  if (code === "HEADING_REPOSITORY_CONFLICT") return copy.conflictError;
  if (code === "INSUFFICIENT_CAPABILITY") return copy.accessError;
  if (code === "INACTIVE_BUSINESS") return copy.inactiveError;
  return copy.headingError;
}

// One plain sentence per kind of defect that changes the result; spaces and numeric headings are handled by the app.
function adviceFor(template: Template, headings: AccountHeading[], copy: Copy, locale: string): string[] {
  const list = (items: string[]) => new Intl.ListFormat(locale, { type: "conjunction" }).format(items);
  const defects = (code: TemplateDefect["code"]) => template.defects.filter((defect) => defect.code === code);
  const sheets = (code: TemplateDefect["code"]) => [...new Set(defects(code).flatMap((defect) => defect.sheet ? [defect.sheet] : []))];
  const advice: string[] = [];
  const broken = defects("BROKEN_REFERENCE").reduce((sum, defect) => sum + (defect.detail.cells ?? 0), 0);
  if (broken > 0) advice.push(fill(plural(copy.defects.brokenReference, broken), { count: broken }));
  const short = template.sheets.filter((sheet) => sheet.safeLastRow < sheet.lastDataRow);
  if (short.length > 0) advice.push(fill(copy.defects.truncatedColumn, { sheets: list(short.map((sheet) => fill(copy.defects.sheetRows, { name: sheet.name, rows: safeRows(sheet) }))) }));
  const stale = sheets("STALE_CLOSING_BALANCE");
  if (stale.length > 0) advice.push(fill(copy.defects.staleClosingBalance, { sheets: list(stale) }));
  const unconsolidated = sheets("UNCONSOLIDATED_SHEET");
  if (unconsolidated.length > 0) advice.push(fill(plural(copy.defects.unconsolidatedSheet, unconsolidated.length), { sheets: list(unconsolidated) }));
  const positions = new Set([...defects("HEADING_TOTAL_NOT_READ"), ...defects("HEADING_TOTAL_READ_TWICE")].map((defect) => defect.position));
  const unusable = headings.filter((heading) => positions.has(heading.position)).map((heading) => heading.displayName);
  if (unusable.length > 0) advice.push(fill(plural(copy.defects.headingTotal, unusable.length), { headings: list(unusable) }));
  const blank = defects("BLANK_HEADING").length;
  if (blank > 0) advice.push(fill(plural(copy.defects.blankHeading, blank), { count: blank }));
  return advice;
}

export default function WorkbookView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].workbookSettings;
  const confirm = useConfirm();
  const toast = useToast();
  const [loaded, setLoaded] = useState(false);
  const [template, setTemplate] = useState<Template | null>(null);
  const [headings, setHeadings] = useState<AccountHeading[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [counts, setCounts] = useState<ImportCounts | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // The categories in use the new workbook calls something else: answered once, and the same file goes again with the answers.
  const [question, setQuestion] = useState<{ file: File; answers: HeadingRenames } & HeadingRenameQuestion | null>(null);
  const [readOnly, setReadOnly] = useState(access !== null && !access.canEdit);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, { place: RowErrorPlace; message: string }>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  const roleName = access ? humanLabel("role", access.role, locale) : null;
  const readOnlyText = roleName ? fill(copy.readOnly, { role: roleName }) : copy.readOnly.replace(/\s*\(\{role\}\)/, "");

  const load = async () => {
    try {
      const [templateResponse, headingsResponse] = await Promise.all([fetch(`/api/businesses/${businessId}/template`), fetch(`/api/businesses/${businessId}/headings`)]);
      if (!templateResponse.ok || !headingsResponse.ok) throw new Error();
      setTemplate(await templateResponse.json() as Template | null);
      setHeadings(await headingsResponse.json() as AccountHeading[]);
      setLoadError(null);
      setLoaded(true);
    } catch {
      setLoadError(copy.loadError);
    }
  };

  useEffect(() => { void load(); }, [businessId]);

  // The picker opens straight from the press (a user gesture); the replace confirmation comes after a file is chosen.
  const upload = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (template && !(await confirm({ title: fill(copy.confirmReplaceTitle, { file: file.name }), body: copy.confirmReplace, confirmLabel: copy.replace, cancelLabel: copy.cancel, tone: "default" }))) return;
    setQuestion(null);
    await send(file);
  };

  const send = async (file: File, answers?: HeadingRenames) => {
    setUploading(true); setUploadError(null); setCounts(null);
    try {
      const body = new FormData();
      body.append("file", file);
      if (answers) body.append("renames", JSON.stringify(answers));
      const response = await fetch(`/api/businesses/${businessId}/template`, { method: "POST", body });
      const payload = await response.json().catch(() => ({})) as ImportCounts & ErrorPayload & { renamed?: HeadingRenameQuestion };
      if (!response.ok) {
        if (response.status === 403) setReadOnly(true);
        setUploadError(uploadErrorFor(response.status, payload.error?.code, copy));
        return;
      }
      if (payload.renamed) {
        setQuestion({ file, ...payload.renamed, answers: Object.fromEntries(payload.renamed.lost.map((heading) => [heading.headingId, heading.proposed])) });
        return;
      }
      setQuestion(null);
      setCounts({ inserted: payload.inserted, updated: payload.updated, unchanged: payload.unchanged, missing: payload.missing });
      await load();
      toast.show({ message: copy.uploaded });
    } catch {
      setUploadError(copy.uploadError);
    } finally {
      setUploading(false);
    }
  };

  const setRowError = (id: string, place: RowErrorPlace, message: string) => setRowErrors((current) => ({ ...current, [id]: { place, message } }));
  const clearRowError = (id: string) => setRowErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)));

  const save = async (heading: AccountHeading, change: HeadingChange, action: string, place: RowErrorPlace, done: (saved: AccountHeading) => string) => {
    if (change.displayName !== undefined) {
      const name = change.displayName.trim();
      if (!name || name.length > 100) { setRowError(heading.id, place, copy.invalidNameError); return; }
      if (name === heading.displayName) { setEditingId(null); clearRowError(heading.id); return; }
      change = { displayName: name };
    }
    setBusy(`${heading.id}:${action}`); clearRowError(heading.id);
    try {
      const response = await fetch(`/api/businesses/${businessId}/headings/${heading.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
      const payload = await response.json() as AccountHeading & ErrorPayload;
      if (!response.ok) {
        if (response.status === 403) setReadOnly(true);
        setRowError(heading.id, place, headingErrorFor(payload.error?.code, copy));
        return;
      }
      setHeadings((current) => current.map((item) => item.id === payload.id ? payload : item));
      if (change.displayName !== undefined) setEditingId(null);
      toast.show({ message: done(payload) });
    } catch {
      setRowError(heading.id, place, headingErrorFor(undefined, copy));
    } finally {
      setBusy(null);
    }
  };

  const stopUsing = async (heading: AccountHeading) => {
    const agreed = await confirm({ title: fill(copy.confirmStopTitle, { name: heading.displayName }), body: copy.confirmStopBody, confirmLabel: copy.deactivate, cancelLabel: copy.cancel, tone: "default" });
    if (agreed) await save(heading, { isActive: false }, "active", "action", (saved) => fill(copy.headingDeactivated, { name: saved.displayName }));
  };

  const renderHeading = (heading: AccountHeading) => {
    const error = rowErrors[heading.id];
    const rowBusy = busy?.startsWith(`${heading.id}:`) ?? false;
    const trailing = heading.templateValue.length - heading.templateValue.trimEnd().length;
    const renameId = `heading-${heading.id}-rename-trigger`;
    const editing = editingId === heading.id;
    return (
      <li className={s.row} key={heading.id}>
        <div className={s.rowMain}>
          <p className={s.rowTitle}>{heading.displayName}</p>
          {heading.templateValue !== heading.displayName && !isStandardHeading(heading) ? (
            <p className={s.rowMeta}>
              {fill(copy.templateLabel, { value: heading.templateValue.trim() ? heading.templateValue.trimEnd() : copy.emptyValue })}
              {heading.templateValue.trim() && trailing > 0 ? ` ${copy.trailingSpace}` : null}
            </p>
          ) : null}
          {heading.blockedReason ? (
            <>
              <Badge tone="negative">{copy.blockedBadge}</Badge>
              <p className={s.rowMeta}>{copy.blocked[heading.blockedReason]}</p>
            </>
          ) : (
            <Badge tone={heading.isActive ? "positive" : "neutral"}>{heading.isActive ? copy.active : copy.inactive}</Badge>
          )}
        </div>
        {!readOnly && !editing ? (
          <div className="lh-row-actions">
            <Button id={renameId} aria-label={fill(copy.renameFor, { name: heading.displayName })} disabled={rowBusy} onClick={() => { clearRowError(heading.id); setEditingId(heading.id); }}>{copy.rename}</Button>
            {!heading.blockedReason ? (
              <Button
                aria-label={`${heading.isActive ? copy.deactivate : copy.activate}: ${heading.displayName}`}
                busy={busy === `${heading.id}:active`}
                disabled={rowBusy}
                onClick={() => heading.isActive ? void stopUsing(heading) : void save(heading, { isActive: true }, "active", "action", (saved) => fill(copy.headingActivated, { name: saved.displayName }))}
              >{heading.isActive ? copy.deactivate : copy.activate}</Button>
            ) : null}
          </div>
        ) : null}
        {editing ? (
          <div className={s.rowForm}>
            <InlineRename
              label={fill(copy.newName, { name: heading.displayName })}
              initial={heading.displayName}
              maxLength={100}
              busy={busy === `${heading.id}:rename`}
              error={error?.place === "rename" ? error.message : null}
              saveLabel={copy.save}
              cancelLabel={copy.cancel}
              triggerId={renameId}
              onSave={(name) => void save(heading, { displayName: name }, "rename", "rename", (saved) => fill(copy.renamed, { name: saved.displayName }))}
              onCancel={() => { setEditingId(null); clearRowError(heading.id); }}
            />
          </div>
        ) : null}
        {error?.place === "action" ? <div className={s.rowForm}><Notice tone="error">{error.message}</Notice></div> : null}
      </li>
    );
  };

  const advice = template ? adviceFor(template, headings, copy, locale) : [];
  const largestGroup = GROUPS.reduce<HeadingGroup | null>((best, group) => {
    const size = headings.filter((heading) => heading.group === group).length;
    return size > (best ? headings.filter((heading) => heading.group === best).length : 0) ? group : best;
  }, null);
  const retry = { label: copy.retry, onClick: () => { setLoadError(null); setLoaded(false); void load(); } };

  return (
    <div className={s.page}>
      <PageHeader title={copy.title} description={copy.description} />
      {readOnly ? <Notice tone="info">{readOnlyText}</Notice> : null}
      {loadError !== null ? <ErrorState title={loadError} body={messages[locale].ui.states.errorBody} retry={retry} /> : null}
      {loadError === null && !loaded ? <LoadingState label={messages[locale].ui.common.loading} /> : null}
      {loadError === null && loaded ? (
        <>
          <section className="lh-card" aria-labelledby="template-title">
            <div className={s.section}>
              <h2 id="template-title">{copy.templateTitle}</h2>
              {template ? <p className={s.line}>{fill(copy.templateCurrent, { name: template.fileName, date: formatDate(template.uploadedAt, locale) })}</p> : <EmptyState title={copy.templateEmptyTitle} body={copy.templateEmpty} />}
              {uploadError ? <Notice tone="error">{uploadError}</Notice> : null}
              {question && !readOnly ? (
                <form className={s.stack} aria-labelledby="renamed-title" onSubmit={(event) => { event.preventDefault(); void send(question.file, question.answers); }}>
                  <h3 id="renamed-title" className={s.rowTitle}>{copy.renamedTitle}</h3>
                  <p className={s.hint}>{copy.renamedBody}</p>
                  {question.lost.map((heading) => (
                    <Field key={heading.headingId} label={heading.name}>
                      {(control) => (
                        <Select {...control} value={question.answers[heading.headingId] ?? ""} onChange={(event) => { const { value } = event.currentTarget; setQuestion({ ...question, answers: { ...question.answers, [heading.headingId]: value === "" ? null : Number(value) } }); }}>
                          {question.names.map((name) => <option key={name.position} value={name.position}>{name.name}</option>)}
                          <option value="">{copy.renamedGone}</option>
                        </Select>
                      )}
                    </Field>
                  ))}
                  <div className="lh-actions">
                    <Button variant="primary" type="submit" busy={uploading} busyLabel={copy.uploading}>{copy.renamedContinue}</Button>
                    <Button disabled={uploading} onClick={() => setQuestion(null)}>{copy.cancel}</Button>
                  </div>
                </form>
              ) : null}
              {!readOnly && !question ? (
                <div className={s.stack}>
                  <input ref={fileInputRef} hidden aria-label={copy.fileLabel} type="file" accept={ACCEPTED_FILES} onChange={(event) => void upload(event.currentTarget)} />
                  <div className="lh-actions">
                    <Button variant="primary" busy={uploading} busyLabel={copy.uploading} onClick={() => fileInputRef.current?.click()}>{template ? copy.replace : copy.upload}</Button>
                  </div>
                  <p className={s.hint}>{copy.fileHint}</p>
                </div>
              ) : null}
              {counts ? <p className={s.line}>{fill(counts.unchanged > 0 ? copy.headingCountsUnchanged : copy.headingCounts, counts)}</p> : null}
              {template ? (
                <div className={s.stack}>
                  <p className={s.line}>{fill(plural(copy.sheetsRead, template.sheets.length), { count: template.sheets.length })}</p>
                  <ul className={s.rows}>{template.sheets.map((sheet) => <li className={s.row} key={sheet.name}><p className={s.line}>{fill(copy.sheetRoom, { name: sheet.name, rows: safeRows(sheet) })}</p></li>)}</ul>
                </div>
              ) : null}
            </div>
          </section>

          {template ? (
            <section className="lh-card" aria-labelledby="advice-title">
              <div className={s.section}>
                <h2 id="advice-title">{copy.adviceTitle}</h2>
                {advice.length === 0 ? <p className={s.line}>{copy.adviceNone}</p> : (
                  <>
                    <p className={s.hint}>{copy.adviceIntro}</p>
                    <ul className={s.rows}>{advice.map((sentence) => <li className={s.row} key={sentence}><p className={s.line}>{sentence}</p></li>)}</ul>
                  </>
                )}
              </div>
            </section>
          ) : null}

          <section className="lh-card" aria-labelledby="chart-title">
            <div className={s.section}>
              <h2 id="chart-title">{copy.chartTitle}</h2>
              {headings.length === 0 ? <EmptyState title={copy.chartEmptyTitle} body={copy.chartEmpty} /> : (
                <>
                  <p className={s.hint}>{copy.chartHint}</p>
                  {GROUPS.map((group) => {
                    const items = headings.filter((heading) => heading.group === group);
                    return items.length === 0 ? null : (
                      <details className="lh-disclosure" key={group} open={group === largestGroup}>
                        <summary>{copy.groups[group]} ({items.length})</summary>
                        <div className={s.disclosureBody}>
                          <ul className={s.rows}>{items.map(renderHeading)}</ul>
                        </div>
                      </details>
                    );
                  })}
                </>
              )}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
