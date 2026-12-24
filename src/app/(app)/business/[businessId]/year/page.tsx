"use client";

import Link from "next/link";
import { use, useEffect, useRef, useState, type ReactNode } from "react";

import { messages } from "@/i18n/config";
import type { YearAnnex } from "@/modules/accounting/annex-service";
import type { ExportBlocker, ExportReport } from "@/modules/accounting/export-service";
import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";
import { parsePounds, sumPence } from "@/modules/accounting/money";
import type { FinancialYear, Movement } from "@/modules/accounting/money-repository";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { YearSummary } from "@/modules/accounting/year-summary";
import type { TemplateDefect } from "@/modules/workbook/template-profile";
import { formatDate, formatMoney } from "@/ui/format";
import { ButtonLink, DataTable, EmptyState, ErrorState, Field, LoadingState, PageHeader, Select } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";
import { Fold } from "../calendar/Fold";

import styles from "./year.module.css";

type Data = { summary: YearSummary; report: ExportReport; accounts: MoneyAccountWithOpening[]; headings: AccountHeading[]; movements: Movement[]; invoices: { unpaid: number; paidPrivately: number } | null };

const GROUPS: HeadingGroup[] = ["income", "cost_of_sales", "expenses", "assets", "liabilities", "equity"];

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
const plural = (forms: { one: string; other: string }, count: number) => count === 1 ? forms.one : forms.other;

// The template defect sentences of the settings screen, worded from the report.
function adviceFor(report: ExportReport, headings: AccountHeading[], copy: typeof messages.en.workbookSettings, locale: string): string[] {
  const list = (items: string[]) => new Intl.ListFormat(locale, { type: "conjunction" }).format(items);
  const defects = (code: TemplateDefect["code"]) => report.defects.filter((defect) => defect.code === code);
  const sheets = (code: TemplateDefect["code"]) => [...new Set(defects(code).flatMap((defect) => defect.sheet ? [defect.sheet] : []))];
  const advice: string[] = [];
  const broken = defects("BROKEN_REFERENCE").reduce((sum, defect) => sum + (defect.detail.cells ?? 0), 0);
  if (broken > 0) advice.push(fill(plural(copy.defects.brokenReference, broken), { count: broken }));
  const short = report.sheets.filter((sheet) => sheets("TRUNCATED_ANALYSIS_COLUMN").includes(sheet.sheetName));
  if (short.length > 0) advice.push(fill(copy.defects.truncatedColumn, { sheets: list(short.map((sheet) => fill(copy.defects.sheetRows, { name: sheet.sheetName, rows: sheet.capacity }))) }));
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

export default function YearPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].yearSummary;
  const settingsCopy = messages[locale].workbookSettings;
  const api = `/api/businesses/${businessId}`;
  const [years, setYears] = useState<FinancialYear[] | null>(null);
  const [yearId, setYearId] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);

  // Only the newest request may write its answer: picking a year quickly twice must not show the first one's figures.
  const latest = useRef(0);

  const load = async (chosen?: string) => {
    const ticket = ++latest.current;
    const current = () => ticket === latest.current;
    setLoading(true);
    if (chosen) setYearId(chosen);
    try {
      const yearsResponse = await fetch(`${api}/financial-years`);
      if (yearsResponse.status === 403) { setForbidden(true); setData(null); return; }
      if (!yearsResponse.ok) throw new Error();
      // The open year first, then the others from the newest.
      const loadedYears = (await yearsResponse.json() as FinancialYear[]).sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || b.startDate.localeCompare(a.startDate));
      const year = loadedYears.find((item) => item.id === chosen) ?? loadedYears[0];
      if (!current()) return;
      setYears(loadedYears);
      setYearId(year?.id ?? "");
      if (year) {
        const id = encodeURIComponent(year.id);
        const responses = await Promise.all([
          fetch(`${api}/financial-years/${id}/summary`),
          fetch(`${api}/financial-years/${id}/export/report`),
          fetch(`${api}/money-accounts?yearId=${id}`),
          fetch(`${api}/headings`),
          fetch(`${api}/movements?yearId=${id}`),
        ]);
        if (responses.some((response) => response.status === 403)) { setForbidden(true); setData(null); return; }
        if (responses.some((response) => !response.ok)) throw new Error();
        const [summary, report, accounts, headings, movements] = await Promise.all(responses.map((response) => response.json())) as [YearSummary, ExportReport, MoneyAccountWithOpening[], AccountHeading[], Movement[]];
        // The closing notes decide which invoices belong to this year.
        const annexResponse = await fetch(`${api}/financial-years/${id}/annex?format=json`);
        const annex = annexResponse.ok ? await annexResponse.json() as YearAnnex : null;
        if (!current()) return;
        setData({ summary, report, accounts, headings, movements, invoices: annex && { unpaid: annex.totals.unpaidInvoices.count, paidPrivately: annex.totals.privatelyPaidInvoices.count } });
      } else {
        setData(null);
      }
      setLoadError(false);
    } catch {
      if (!current()) return;
      // On any failure the old figures go, so a stale card never stands under an error.
      setData(null);
      setLoadError(true);
    } finally {
      if (current()) setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [businessId]);

  const exportUrl = `${api}/financial-years/${encodeURIComponent(yearId)}`;
  const home = hrefFor(`/business/${businessId}`);
  const fixLink = (path: string, label: string) => <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}${path}`)}>{label}</ButtonLink>;

  /** What stops the workbook, in one sentence, and the screen where it is settled. */
  const blockerRow = (blocker: ExportBlocker, { accounts, movements }: Data): { text: string; fix?: ReactNode } => {
    const accountName = (id: string) => accounts.find((account) => account.id === id)?.name ?? id;
    switch (blocker.code) {
      case "UNCODED_MOVEMENTS": return { text: fill(plural(copy.blockers.UNCODED_MOVEMENTS, blocker.count), { count: blocker.count }), fix: fixLink("/movements/review", copy.fixLinks.tray) };
      case "UNUSABLE_HEADING":
      case "STANDARD_HEADING": {
        const count = movements.filter((movement) => movement.headingId !== null && blocker.headingIds.includes(movement.headingId)).length;
        return { text: fill(plural(copy.blockers[blocker.code], count), { count }), fix: fixLink("/movements", copy.fixLinks.movements) };
      }
      case "ACCOUNT_SHEET_MISSING": return { text: blocker.sheetName === null ? fill(copy.blockers.ACCOUNT_SHEET_NONE, { account: accountName(blocker.accountId) }) : fill(copy.blockers.ACCOUNT_SHEET_MISSING, { account: accountName(blocker.accountId), sheet: blocker.sheetName }), fix: fixLink("/settings/accounts", copy.fixLinks.accounts) };
      case "ACCOUNT_SHEET_SHARED": return { text: fill(copy.blockers.ACCOUNT_SHEET_SHARED, { accounts: new Intl.ListFormat(locale, { type: "conjunction" }).format(blocker.accountIds.map(accountName)), sheet: blocker.sheetName }), fix: fixLink("/settings/accounts", copy.fixLinks.accounts) };
      case "SHEET_CAPACITY_EXCEEDED": return { text: fill(copy.blockers.SHEET_CAPACITY_EXCEEDED, { sheet: blocker.sheetName, capacity: blocker.capacity, rows: blocker.rows }) };
      case "NO_TEMPLATE":
      case "TEMPLATE_UNREADABLE":
      case "TEMPLATE_NOT_WRITABLE": return { text: copy.blockers[blocker.code], fix: fixLink("/settings/workbook", copy.fixLinks.template) };
      case "YEAR_NOT_FOUND": return { text: copy.blockers.YEAR_NOT_FOUND };
      default: return { text: copy.blockers.unknown };
    }
  };

  /** Everything of the year in one archive: what most accountants ask for, so it goes before the workbook. */
  const renderArchive = () => {
    const words = messages[locale].filings.handoff;
    return (
      <section className={`lh-card ${compact.stack}`} aria-labelledby="archive-title">
        <h2 className={compact.title} id="archive-title">{words.title}</h2>
        <p>{words.intro}</p>
        <div className="lh-actions"><ButtonLink variant="primary" href={`${api}/filings/handoff?yearId=${encodeURIComponent(yearId)}`} download>{words.download}</ButtonLink></div>
      </section>
    );
  };

  const renderWorkbook = (current: Data) => {
    const { report } = current;
    const written = report.sheets.reduce((sum, sheet) => sum + sheet.rowsWritten, 0);
    const annex = <ButtonLink variant="secondary" href={`${exportUrl}/annex`} download>{copy.annex}</ButtonLink>;
    return (
      <section className={`lh-card ${compact.stack}`} aria-labelledby="workbook-title">
        <h2 className={compact.title} id="workbook-title">{copy.workbookTitle}</h2>
        {report.blockers.some((blocker) => blocker.code === "NO_TEMPLATE") ? (
          // Without a workbook there is nothing to fix: the workbook is optional and the closing notes stand alone.
          <>
            <p>{copy.workbookOptional}</p>
            <div className="lh-actions">{annex}{fixLink("/settings/workbook", copy.fixLinks.template)}</div>
          </>
        ) : report.blocked ? (
          <div className={compact.tight}>
            <h3 className={compact.subtitle}>{copy.blockedTitle}</h3>
            <ul className={compact.rows}>
              {report.blockers.map((blocker, index) => {
                const { text, fix } = blockerRow(blocker, current);
                return <li className={compact.row} key={index}><p className={compact.main}>{text}</p>{fix ? <div className={compact.side}>{fix}</div> : null}</li>;
              })}
            </ul>
          </div>
        ) : (
          <>
            <p>{fill(plural(copy.workbookReady, written), { count: written })}</p>
            <div className="lh-actions">
              <ButtonLink variant="secondary" href={`${exportUrl}/export`} download>{copy.download}</ButtonLink>
              {annex}
            </div>
            <details className="lh-disclosure">
              <summary>{copy.sheetsTitle}</summary>
              <ul className={styles.sheets}>{report.sheets.map((sheet) => <li key={sheet.sheetName}>{fill(copy.sheetRows, { name: sheet.sheetName, rows: sheet.rowsWritten, capacity: sheet.capacity })}</li>)}</ul>
            </details>
          </>
        )}
      </section>
    );
  };

  const renderAdvice = ({ report, headings }: Data) => {
    // Only a template that was read has defects and sheets to talk about.
    if (report.sheets.length === 0) return null;
    const advice = adviceFor(report, headings, settingsCopy, locale);
    if (report.unconsolidatedTransferCount > 0) advice.push(fill(plural(copy.unconsolidatedTransfers, report.unconsolidatedTransferCount), { count: report.unconsolidatedTransferCount }));
    if (report.openingBalancesNeedTrialBalanceEntry) advice.push(copy.openingBalances);
    return (
      <Fold id="advice" title={copy.adviceTitle} side={advice.length || undefined}>
        <p className={compact.muted}>{settingsCopy.adviceIntro}</p>
        <ul className={styles.sheets}>{advice.map((sentence) => <li key={sentence}>{sentence}</li>)}</ul>
      </Fold>
    );
  };

  const renderAccounts = ({ summary, accounts, movements }: Data) => {
    const rows = accounts.flatMap((account) => {
      const totals = summary.byAccount.find((row) => row.accountId === account.id);
      if (!totals) return [];
      const amounts = movements.filter((movement) => movement.moneyAccountId === account.id).map((movement) => parsePounds(movement.amount));
      return [{ id: account.id, name: account.name, opening: totals.openingPence, moneyIn: sumPence(amounts.filter((pence) => pence > 0)), moneyOut: -sumPence(amounts.filter((pence) => pence < 0)), closing: totals.closingPence }];
    });
    if (rows.length === 0) return null;
    return (
      <div className={compact.tight}>
        <h2 className={compact.title}>{copy.accountsTitle}</h2>
        <div className={`${compact.table} ${styles.accounts}`}>
          <DataTable
            compact
            caption={copy.accountsTitle}
            captionHidden
            rows={rows}
            rowKey={(row) => row.id}
            empty={null}
            columns={[
              { key: "name", header: copy.accountName, primary: true, cell: (row) => row.name },
              { key: "opening", header: copy.opening, align: "end", cell: (row) => formatMoney(row.opening) },
              { key: "in", header: copy.moneyIn, align: "end", cell: (row) => formatMoney(row.moneyIn) },
              { key: "out", header: copy.moneyOut, align: "end", cell: (row) => formatMoney(row.moneyOut) },
              { key: "closing", header: copy.closing, align: "end", cell: (row) => <strong>{formatMoney(row.closing)}</strong> },
            ]}
          />
        </div>
      </div>
    );
  };

  const renderTotals = ({ summary, headings, invoices }: Data) => {
    const pence = new Map(summary.byHeading.map((row) => [row.headingId, row.pence]));
    const sections = GROUPS.map((group) => ({ group, rows: headings.filter((heading) => heading.group === group && (pence.get(heading.id) ?? 0) !== 0) })).filter((section) => section.rows.length > 0);
    return (
      <Fold id="totals" title={copy.totalsTitle}>
        {sections.length === 0 ? <p>{copy.totalsEmpty}</p> : (
          <div className={styles.grid}>
            {sections.map(({ group, rows }) => (
              <article className={styles.group} key={group} aria-labelledby={`group-${group}`}>
                <h3 className={compact.subtitle} id={`group-${group}`}>{settingsCopy.groups[group]}</h3>
                <dl className={styles.pairs}>
                  {rows.map((heading) => <div key={heading.id}><dt>{heading.displayName}</dt><dd>{formatMoney(pence.get(heading.id)!)}</dd></div>)}
                  <div className={styles.subtotal}><dt>{copy.subtotal}</dt><dd>{formatMoney(sumPence(rows.map((heading) => pence.get(heading.id)!)))}</dd></div>
                </dl>
              </article>
            ))}
          </div>
        )}
        <ul className={styles.sheets}>
          <li>{summary.uncodedCount > 0
            ? <Link href={hrefFor(`/business/${businessId}/movements/review`)}>{fill(plural(copy.uncoded, summary.uncodedCount), { count: summary.uncodedCount })}</Link>
            : fill(plural(copy.uncoded, 0), { count: 0 })}</li>
          {invoices ? (
            <>
              <li>{invoices.unpaid > 0
                ? <Link href={`${hrefFor(`/business/${businessId}/invoices`)}&status=unpaid`}>{fill(copy.unpaid, { count: invoices.unpaid })}</Link>
                : fill(copy.unpaid, { count: invoices.unpaid })}</li>
              <li>{fill(copy.paidPrivately, { count: invoices.paidPrivately })}</li>
            </>
          ) : <li>{copy.countsUnavailable}</li>}
        </ul>
      </Fold>
    );
  };

  const hasYear = !forbidden && years !== null && years.length > 0;

  return (
    <div className={compact.page}>
      <PageHeader title={copy.title} description={copy.description} />

      {forbidden && (
        <EmptyState title={copy.forbiddenTitle} body={copy.forbidden} action={<ButtonLink variant="secondary" href={home}>{copy.backHome}</ButtonLink>} />
      )}
      {!forbidden && loadError && (
        <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: copy.retry, onClick: () => void load(yearId || undefined) }} />
      )}
      {!forbidden && !loadError && years === null && <LoadingState label={copy.loading} />}
      {!forbidden && !loadError && years?.length === 0 && (
        <EmptyState title={copy.noYearTitle} body={copy.noYearBody} action={<ButtonLink variant="primary" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{copy.noYearLink}</ButtonLink>} />
      )}

      {hasYear && (
        <div className={styles.picker} data-testid="year-card">
          <Field label={copy.yearLabel}>
            {(control) => (
              <Select {...control} value={yearId} onChange={(event) => void load(event.target.value)}>
                {years.map((year) => <option key={year.id} value={year.id}>{fill(year.status === "closed" ? copy.closedRange : copy.range, { start: formatDate(year.startDate, locale), end: formatDate(year.endDate, locale) })}</option>)}
              </Select>
            )}
          </Field>
          <p className="sr-only" role="status" aria-live="polite">{loading ? copy.loading : ""}</p>
        </div>
      )}
      {hasYear && !data && !loadError && loading ? <LoadingState label={copy.loading} /> : null}

      {hasYear && data && (
        <div className={`${compact.page} ${loading ? compact.busy : ""}`} aria-busy={loading}>
          {renderArchive()}
          {renderWorkbook(data)}
          {renderAccounts(data)}
          <div className={`lh-card ${compact.folds}`}>
            {renderTotals(data)}
            {renderAdvice(data)}
          </div>
        </div>
      )}
    </div>
  );
}
