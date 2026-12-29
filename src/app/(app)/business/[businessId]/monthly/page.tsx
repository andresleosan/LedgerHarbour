"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { use, useCallback, useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import type { MonthlyStep, MonthlyView } from "@/modules/experience/monthly";
import { t } from "@/modules/experience/text";
import { capitalised, localeHref } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/home.module.css";
import { incompleteText } from "@/modules/experience/ui/incomplete-text";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import { formatMonth } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Button, ButtonLink, EmptyState, ErrorState, LoadingState, Notice, PageHeader, Row, Rows, TextInput } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The page that resolves each open step. A step with no entry gets no link. */
const STEP_PAGE: Record<string, string> = {
  bank_covered: "/movements/import",
  tray_empty: "/movements/review",
  bank_reconciled: "/bank",
  mark_reviewed: "/bank",
  add_balances: "/bank",
  loans_split: "/bank",
  payroll_tied: "/payroll",
  suspense_nil: "/movements/review",
  link_headings: "/settings/chart",
};

function currentMonth(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
}

function shift(month: string, delta: number): string {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** EXP-4: the short monthly check. */
export default function MonthlyPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const router = useRouter();
  const pathname = usePathname();
  const queryMonth = useSearchParams().get("month");
  const month = queryMonth && MONTH.test(queryMonth) ? queryMonth : null;
  const [view, setView] = useState<MonthlyView | null>(null);
  const [typed, setTyped] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [reloading, setReloading] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    setReloading(true);
    try {
      const response = await fetch(`/api/businesses/${businessId}/monthly${month ? `?month=${month}` : ""}`);
      // Read to the end even when it is late: an answer nobody reads keeps its connection taken.
      if (mine !== latest.current) { await response.arrayBuffer(); return; }
      if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      const loaded = await response.json() as MonthlyView;
      setView(loaded); setTyped(loaded.month); setState("ready");
    } catch { if (mine === latest.current) setState("error"); } finally { if (mine === latest.current) setReloading(false); }
  }, [businessId, month]);
  useEffect(() => { void load(); }, [load]);

  const goTo = (next: string) => router.replace(localeHref(`${pathname}?month=${next}`, locale));
  const shown = view?.month ?? typed;
  // The month in course still has no statement: that is not something left undone.
  const current = shown >= currentMonth();
  const open = view?.steps.filter((step) => step.status === "open" && !(current && step.key === "bank_covered")) ?? [];
  const fine = view?.steps.filter((step) => step.status === "done") ?? [];
  const notNeeded = view?.steps.filter((step) => step.status === "not_applicable") ?? [];
  const noBank = view?.steps.some((step) => step.key === "bank_covered" && step.status === "not_applicable") ?? false;
  const monthName = MONTH.test(shown) ? formatMonth(shown, locale) : "";
  const steps = messages[locale].experience.monthly.steps as Record<string, string>;
  const statuses = messages[locale].experience.monthly.statuses as Record<string, string>;
  /** One name for each thing, the same as in the rest of the app. The server's sentence serves the GST and the year end too. */
  const said = (step: MonthlyStep) => {
    const count = Number(/^\d+/.exec(step.detail)?.[0] ?? Number.NaN);
    const counted = (one: string, many: string) => t(locale, count === 1 ? one : many, { count });
    if (step.status === "open") {
      if (step.fix === "link_headings" || step.fix === "books_behind" || (step.key === "suspense_nil" && !step.fix)) return incompleteText(step, locale).text;
      if (count > 0 && step.key === "tray_empty") return counted("monthly.linesOne", "monthly.lines");
      if (count > 0 && step.key === "bank_reconciled" && !step.fix) return counted("monthly.statementsOne", "monthly.statements");
      if (count > 0 && step.key === "payroll_tied" && step.detail.endsWith("not posted yet.")) return counted("monthly.payRunsOne", "monthly.payRuns");
    }
    return humanizeServerText(locale === "es" ? step.es : step.detail, locale);
  };

  return (
    <div className={"lh-page"}>
      <PageHeader title={t(locale, "monthly.title")} />
      {state === "loading" && <LoadingState label={t(locale, "monthly.loading")} />}
      {state === "error" && <ErrorState title={t(locale, "common.loadErrorTitle")} body={t(locale, "common.loadErrorBody")} retry={{ label: t(locale, "common.retry"), onClick: () => { setState("loading"); void load(); } }} />}
      {state === "forbidden" && <EmptyState title={t(locale, "common.forbiddenTitle")} body={t(locale, "common.forbiddenBody")} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}`, locale)}>{t(locale, "common.toHome")}</ButtonLink>} />}
      {state === "ready" && view && (
        <>
          <div className={styles.monthRow}>
            <Button iconOnly variant="secondary" aria-label={t(locale, "monthly.previous")} onClick={() => goTo(shift(shown, -1))} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>} />
            <TextInput type="month" aria-label={t(locale, "monthly.month")} value={typed} onChange={(event) => { setTyped(event.target.value); if (MONTH.test(event.target.value)) goTo(event.target.value); }} />
            <Button iconOnly variant="secondary" aria-label={t(locale, "monthly.next")} disabled={shown >= currentMonth()} onClick={() => goTo(shift(shown, 1))} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>} />
          </div>
          <div className={styles.busy} aria-busy={reloading || undefined}>
            {view.steps.length === 0 ? <EmptyState title={t(locale, "monthly.emptyTitle")} body={t(locale, "monthly.emptyBody")} /> : (
              <div className={styles.stack}>
                {open.length > 0 ? (
                  <section className={`lh-card ${styles.compactCard}`} aria-labelledby="monthly-open">
                    <h2 className={styles.cardTitle} id="monthly-open">{capitalised(t(locale, open.length === 1 ? "monthly.openTitleOne" : "monthly.openTitle", { month: monthName, count: open.length }))}</h2>
                    <Rows labelledBy="monthly-open">
                      {open.map((step) => {
                        const page = STEP_PAGE[step.fix ?? step.key];
                        return <Row key={step.key} title={<span data-testid="monthly-step" data-status={step.status} data-step={step.key}>{said(step)}</span>} href={page ? localeHref(`/business/${businessId}${page}`, locale) : undefined} />;
                      })}
                    </Rows>
                    {current && <p className={styles.muted}>{capitalised(t(locale, "monthly.notOver", { month: monthName }))}</p>}
                  </section>
                ) : noBank ? <EmptyState title={t(locale, "monthly.nothingTitle")} body={t(locale, "monthly.nothingBody")} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}/movements/import`, locale)}>{t(locale, "monthly.bring")}</ButtonLink>} />
                  : current ? <Notice tone="info">{capitalised(t(locale, "monthly.notOver", { month: monthName }))}</Notice>
                  : <Notice tone="success">{t(locale, "monthly.allDone", { month: monthName })}</Notice>}
                {fine.length + notNeeded.length > 0 && (
                  <details className="lh-disclosure" data-testid="monthly-done">
                    <summary>{fine.length === 0 ? statuses.not_applicable : fine.length === 1 ? t(locale, "monthly.doneOne") : t(locale, "monthly.doneCount", { count: fine.length })}</summary>
                    <ul className={styles.notes}>
                      {[...fine, ...notNeeded].map((step) => <li key={step.key} data-testid="monthly-step" data-status={step.status}><strong>{labelFrom(steps, step.key, t(locale, "monthly.stepUnknown"))}</strong> ({labelFrom(statuses, step.status, t(locale, "monthly.statusUnknown")).toLowerCase()}). {said(step)}</li>)}
                    </ul>
                  </details>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
