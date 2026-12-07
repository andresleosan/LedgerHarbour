"use client";

import { use, useEffect, useState } from "react";

import type { MonthlyView } from "@/modules/experience/monthly";
import { t } from "@/modules/experience/text";
import styles from "@/modules/experience/ui/experience.module.css";
import { localeHref } from "@/modules/experience/ui/format";
import { useUrlLocale } from "@/ui/useUrlLocale";

/** EXP-4: the short monthly check. */
export default function MonthlyPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const [month, setMonth] = useState<string | null>(null);
  const [view, setView] = useState<MonthlyView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");

  const load = async (chosen: string | null) => {
    try {
      const response = await fetch(`/api/businesses/${businessId}/monthly${chosen ? `?month=${chosen}` : ""}`);
      if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      const loaded = await response.json() as MonthlyView;
      setView(loaded); setMonth(loaded.month); setState("ready");
    } catch { setState("error"); }
  };
  useEffect(() => { void load(null); }, [businessId]);

  const open = view?.steps.filter((step) => step.status === "open").length ?? 0;
  return (
    <section className={styles.page} aria-labelledby="monthly-title">
      <header><h1 id="monthly-title">{t(locale, "monthly.title")}</h1><p className={styles.intro}>{t(locale, "monthly.intro")}</p></header>
      {state === "loading" && <p role="status">{t(locale, "common.loading")}</p>}
      {state === "forbidden" && <p className={styles.problem} role="alert">{t(locale, "common.forbidden")}</p>}
      {state === "error" && <p className={styles.problem} role="alert">{t(locale, "common.loadError")}</p>}
      {state === "ready" && view && <>
        <div className={styles.form}><label>{t(locale, "monthly.month")}<input type="month" value={month ?? view.month} onChange={(event) => { setMonth(event.target.value); if (/^\d{4}-\d{2}$/.test(event.target.value)) void load(event.target.value); }} /></label></div>
        {view.steps.length === 0 ? <p className={styles.muted}>{t(locale, "monthly.empty")}</p> : <>
          <p className={view.allDone ? styles.notice : styles.problem} role="status">{view.allDone ? t(locale, "monthly.allDone") : open === 1 ? t(locale, "monthly.openStep") : t(locale, "monthly.openSteps", { count: open })}</p>
          <ul className={styles.list}>{view.steps.map((step) => (
            <li className={styles.item} key={step.key} data-testid="monthly-step" data-status={step.status}>
              <div className={styles.itemHead}><p className={styles.title}>{t(locale, `monthly.steps.${step.key}`)}</p><span className={`${styles.badge} ${step.status === "open" ? styles.badgeTop : ""}`}>{t(locale, `monthly.statuses.${step.status}`)}</span></div>
              <p className={styles.muted}>{step.detail}</p>
            </li>))}</ul>
          {!view.allDone && <div><a className={`${styles.button} ${styles.buttonPrimary}`} href={localeHref(`/business/${businessId}/inbox`, locale)}>{t(locale, "monthly.go")}</a></div>}
        </>}
      </>}
    </section>
  );
}
