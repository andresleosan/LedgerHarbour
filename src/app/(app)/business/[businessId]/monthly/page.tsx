"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { use, useCallback, useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import type { MonthlyStep, MonthlyView } from "@/modules/experience/monthly";
import { t } from "@/modules/experience/text";
import { localeHref } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/home.module.css";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import { labelFrom } from "@/ui/labels/human-label";
import { Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, TextInput } from "@/ui/primitives";
import { RowChevron } from "@/ui/RowChevron";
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
      if (mine !== latest.current) return;
      if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      const loaded = await response.json() as MonthlyView;
      setView(loaded); setTyped(loaded.month); setState("ready");
    } catch { if (mine === latest.current) setState("error"); } finally { if (mine === latest.current) setReloading(false); }
  }, [businessId, month]);
  useEffect(() => { void load(); }, [load]);

  const goTo = (next: string) => router.replace(localeHref(`${pathname}?month=${next}`, locale));
  const shown = view?.month ?? typed;
  const open = view?.steps.filter((step) => step.status === "open") ?? [];
  const fine = view?.steps.filter((step) => step.status !== "open") ?? [];
  const steps = messages[locale].experience.monthly.steps as Record<string, string>;
  const statuses = messages[locale].experience.monthly.statuses as Record<string, string>;
  const said = (step: MonthlyStep) => step.fix === "link_headings" && step.count ? t(locale, step.count === 1 ? "dashboard.gapLinkOne" : "dashboard.gapLink", { count: step.count }) : humanizeServerText(locale === "es" ? step.es : step.detail, locale);

  return (
    <div className={`${styles.page} ${styles.narrow}`}>
      <PageHeader title={t(locale, "monthly.title")} description={t(locale, "monthly.intro")} />
      {state === "loading" && <LoadingState label={t(locale, "monthly.loading")} />}
      {state === "error" && <ErrorState title={t(locale, "common.loadErrorTitle")} body={t(locale, "common.loadErrorBody")} retry={{ label: t(locale, "common.retry"), onClick: () => { setState("loading"); void load(); } }} />}
      {state === "forbidden" && <EmptyState title={t(locale, "common.forbiddenTitle")} body={t(locale, "common.forbiddenBody")} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}`, locale)}>{t(locale, "common.toHome")}</ButtonLink>} />}
      {state === "ready" && view && (
        <>
          <div className={styles.monthRow}>
            <Button iconOnly variant="secondary" aria-label={t(locale, "monthly.previous")} onClick={() => goTo(shift(shown, -1))} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>} />
            <Field label={t(locale, "monthly.month")}>
              {(control) => <TextInput {...control} type="month" value={typed} onChange={(event) => { setTyped(event.target.value); if (MONTH.test(event.target.value)) goTo(event.target.value); }} />}
            </Field>
            <Button iconOnly variant="secondary" aria-label={t(locale, "monthly.next")} disabled={shown >= currentMonth()} onClick={() => goTo(shift(shown, 1))} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>} />
          </div>
          <div className={styles.busy} aria-busy={reloading || undefined}>
            {view.steps.length === 0 ? <EmptyState title={t(locale, "monthly.emptyTitle")} body={t(locale, "monthly.emptyBody")} /> : (
              <div className={styles.stack}>
                {open.length === 0 ? <Notice tone="success">{t(locale, "monthly.allDone")}</Notice> : (
                  <section className={`lh-card ${styles.compactCard}`} aria-labelledby="monthly-open">
                    <h2 className={styles.cardTitle} id="monthly-open">{open.length === 1 ? t(locale, "monthly.openTitleOne") : t(locale, "monthly.openTitle", { count: open.length })}</h2>
                    <ul className={styles.rows}>
                      {open.map((step) => {
                        const fix = step.fix ?? step.key;
                        return (
                        <li className={styles.taskRowLink} key={step.key} data-testid="monthly-step" data-status={step.status} data-step={step.key}>
                          {STEP_PAGE[fix]
                            ? <Link className={styles.taskLink} href={localeHref(`/business/${businessId}${STEP_PAGE[fix]}`, locale)}><h3 className={styles.taskTitle}>{said(step)}</h3><RowChevron /></Link>
                            : <h3 className={`${styles.taskLink} ${styles.taskTitle}`}>{said(step)}</h3>}
                        </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
                {fine.length > 0 && (
                  <details className="lh-disclosure" data-testid="monthly-done">
                    <summary>{fine.length === 1 ? t(locale, "monthly.doneOne") : t(locale, "monthly.doneCount", { count: fine.length })}</summary>
                    <ul className={styles.notes}>
                      {fine.map((step) => <li key={step.key} data-testid="monthly-step" data-status={step.status}><strong>{labelFrom(steps, step.key, t(locale, "monthly.stepUnknown"))}</strong> ({labelFrom(statuses, step.status, t(locale, "monthly.statusUnknown")).toLowerCase()}). {said(step)}</li>)}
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
