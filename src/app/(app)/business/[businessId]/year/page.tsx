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
import { Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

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
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);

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
      setLoadedAt(new Date());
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

  const blockerSentence = (blocker: ExportBlocker, { accounts, movements }: Data): ReactNode => {
    const accountName = (id: string) => accounts.find((account) => account.id === id)?.name ?? id;
    switch (blocker.code) {
      case "UNCODED_MOVEMENTS": return <>{fill(plural(copy.blockers.UNCODED_MOVEMENTS, blocker.count), { count: blocker.count })}{fixLink("/movements/import", copy.fixLinks.tray)}</>;
      case "UNUSABLE_HEADING": {
        const count = movements.filter((movement) => movement.headingId !== null && blocker.headingIds.includes(movement.headingId)).length;
        return <>{fill(plural(copy.blockers.UNUSABLE_HEADING, count), { count })}{fixLink("/movements", copy.fixLinks.movements)}</>;
      }
      case "STANDARD_HEADING": {
        const count = movements.filter((movement) => movement.headingId !== null && blocker.headingIds.includes(movement.headingId)).length;
        return <>{fill(plural(copy.blockers.STANDARD_HEADING, count), { count })}{fixLink("/movements", copy.fixLinks.movements)}</>;
      }
      case "ACCOUNT_SHEET_MISSING": return <>{blocker.sheetName === null ? fill(copy.blockers.ACCOUNT_SHEET_NONE, { account: accountName(blocker.accountId) }) : fill(copy.blockers.ACCOUNT_SHEET_MISSING, { account: accountName(blocker.accountId), sheet: blocker.sheetName })}{fixLink("/settings/accounts", copy.fixLinks.accounts)}</>;
      case "ACCOUNT_SHEET_SHARED": return <>{fill(copy.blockers.ACCOUNT_SHEET_SHARED, { accounts: new Intl.ListFormat(locale, { type: "conjunction" }).format(blocker.accountIds.map(accountName)), sheet: blocker.sheetName })}{fixLink("/settings/accounts", copy.fixLinks.accounts)}</>;
      case "SHEET_CAPACITY_EXCEEDED": return fill(copy.blockers.SHEET_CAPACITY_EXCEEDED, { sheet: blocker.sheetName, capacity: blocker.capacity, rows: blocker.rows });
      case "NO_TEMPLATE": return <>{copy.blockers.NO_TEMPLATE}{fixLink("/settings/workbook", copy.fixLinks.template)}</>;
      case "TEMPLATE_UNREADABLE":
      case "TEMPLATE_NOT_WRITABLE": return <>{copy.blockers[blocker.code]}{fixLink("/settings/workbook", copy.fixLinks.template)}</>;
      case "YEAR_NOT_FOUND": return copy.blockers.YEAR_NOT_FOUND;
      default: return copy.blockers.unknown;
    }
  };

  const renderWorkbook = (current: Data) => {
    const { report } = current;
    return (
      <section className={`lh-card ${styles.section}`} aria-labelledby="workbook-title">
        <h2 id="workbook-title">{copy.workbookTitle}</h2>
        {report.blockers.some((blocker) => blocker.code === "NO_TEMPLATE") ? (
          // Without a workbook there is nothing to fix: the workbook is optional and the closing notes stand alone.
          <>
            <p>{copy.workbookOptional}</p>
            <div className="lh-actions">
              {fixLink("/settings/workbook", copy.fixLinks.template)}
              <ButtonLink variant="secondary" href={`${exportUrl}/annex`} download>{copy.annex}</ButtonLink>
            </div>
          </>
        ) : report.blocked ? (
          <Notice tone="warning">
            <h3>{copy.blockedTitle}</h3>
            <p>{copy.blockedIntro}</p>
            <ul className={styles.list}>{report.blockers.map((blocker, index) => <li key={index}>{blockerSentence(blocker, current)}</li>)}</ul>
          </Notice>
        ) : (
          <>
            <p>{fill(plural(copy.workbookReady, report.sheets.reduce((sum, sheet) => sum + sheet.rowsWritten, 0)), { count: report.sheets.reduce((sum, sheet) => sum + sheet.rowsWritten, 0) })}</p>
            <div className="lh-actions">
              <ButtonLink variant="primary" href={`${exportUrl}/export`} download>{copy.download}</ButtonLink>
              <ButtonLink variant="secondary" href={`${exportUrl}/annex`} download>{copy.annex}</ButtonLink>
            </div>
            <ul className={styles.sheets}>{report.sheets.map((sheet) => <li key={sheet.sheetName}>{fill(copy.sheetRows, { name: sheet.sheetName, rows: sheet.rowsWritten, capacity: sheet.capacity })}</li>)}</ul>
          </>
        )}
      </section>
    );
  };

  const renderNext = () => (
    <section className={`lh-card ${styles.section}`} aria-labelledby="next-title">
      <h2 id="next-title">{copy.nextTitle}</h2>
      <div className="lh-actions">
        <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/year-end`)}>{copy.nextYearEnd}</ButtonLink>
        <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/reports`)}>{copy.nextReports}</ButtonLink>
        <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/filings`)}>{copy.nextFilings}</ButtonLink>
      </div>
    </section>
  );

  const renderAdvice = ({ report, headings }: Data) => {
    // Only a template that was read has defects and sheets to talk about.
    if (report.sheets.length === 0) return null;
    const advice = adviceFor(report, headings, settingsCopy, locale);
    if (report.unconsolidatedTransferCount > 0) advice.push(fill(plural(copy.unconsolidatedTransfers, report.unconsolidatedTransferCount), { count: report.unconsolidatedTransferCount }));
    if (report.openingBalancesNeedTrialBalanceEntry) advice.push(copy.openingBalances);
    return (
      <section className={`lh-card ${styles.section}`} aria-labelledby="advice-title">
        <h2 id="advice-title">{copy.adviceTitle}</h2>
        <p>{settingsCopy.adviceIntro}</p>
        <ul className={styles.sheets}>{advice.map((sentence) => <li key={sentence}>{sentence}</li>)}</ul>
      </section>
    );
  };

  const renderAccounts = ({ summary, accounts, movements }: Data) => (
    <section className={`lh-card ${styles.section}`} aria-labelledby="accounts-title">
      <h2 id="accounts-title">{copy.accountsTitle}</h2>
      <div className={styles.grid}>
        {accounts.flatMap((account) => {
          const totals = summary.byAccount.find((row) => row.accountId === account.id);
          if (!totals) return [];
          const amounts = movements.filter((movement) => movement.moneyAccountId === account.id).map((movement) => parsePounds(movement.amount));
          const moneyIn = sumPence(amounts.filter((pence) => pence > 0));
          const moneyOut = -sumPence(amounts.filter((pence) => pence < 0));
          return [(
            <article className="lh-inset" key={account.id} aria-labelledby={`account-${account.id}`}>
              <h3 id={`account-${account.id}`}>{account.name}</h3>
              <dl className={styles.pairs}>
                <div><dt>{copy.opening}</dt><dd>{formatMoney(totals.openingPence)}</dd></div>
                <div><dt>{copy.moneyIn}</dt><dd>{formatMoney(moneyIn)}</dd></div>
                <div><dt>{copy.moneyOut}</dt><dd>{formatMoney(moneyOut)}</dd></div>
                <div><dt>{copy.closing}</dt><dd>{formatMoney(totals.closingPence)}</dd></div>
              </dl>
            </article>
          )];
        })}
      </div>
    </section>
  );

  const renderTotals = ({ summary, headings, invoices }: Data) => {
    const pence = new Map(summary.byHeading.map((row) => [row.headingId, row.pence]));
    const sections = GROUPS.map((group) => ({ group, rows: headings.filter((heading) => heading.group === group && (pence.get(heading.id) ?? 0) !== 0) })).filter((section) => section.rows.length > 0);
    return (
      <section className={`lh-card ${styles.section}`} aria-labelledby="totals-title">
        <h2 id="totals-title">{copy.totalsTitle}</h2>
        <p>{copy.totalsHint}</p>
        {sections.length === 0 ? <p>{copy.totalsEmpty}</p> : (
          <div className={styles.grid}>
            {sections.map(({ group, rows }) => (
              <article className="lh-inset" key={group} aria-labelledby={`group-${group}`}>
                <h3 id={`group-${group}`}>{settingsCopy.groups[group]}</h3>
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
            ? <Link href={hrefFor(`/business/${businessId}/movements/import`)}>{fill(plural(copy.uncoded, summary.uncodedCount), { count: summary.uncodedCount })}</Link>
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
      </section>
    );
  };

  const hasYear = !forbidden && years !== null && years.length > 0;
  const statusText = loading ? copy.loading : loadedAt && !loadError ? fill(copy.loadedAt, { time: new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(loadedAt) }) : "";

  return (
    <div className={styles.page}>
      <PageHeader
        title={copy.title}
        description={copy.description}
        actions={hasYear ? <Button variant="secondary" disabled={loading} onClick={() => void load(yearId)}>{copy.refresh}</Button> : undefined}
      />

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
        <div className={`lh-card ${styles.section}`} data-testid="year-card">
          <div className={styles.picker}>
            <Field label={copy.yearLabel}>
              {(control) => (
                <Select {...control} value={yearId} onChange={(event) => void load(event.target.value)}>
                  {years.map((year) => <option key={year.id} value={year.id}>{fill(year.status === "closed" ? copy.closedRange : copy.range, { start: formatDate(year.startDate, locale), end: formatDate(year.endDate, locale) })}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <p role="status" aria-live="polite">{statusText}</p>
        </div>
      )}

      {hasYear && data && (
        <div className={`${styles.page} ${loading ? styles.busy : ""}`} aria-busy={loading}>
          {renderWorkbook(data)}
          {renderNext()}
          {renderAccounts(data)}
          {renderTotals(data)}
          {renderAdvice(data)}
        </div>
      )}
    </div>
  );
}
