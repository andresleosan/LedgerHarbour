"use client";

import { use, useEffect, useState } from "react";

import { ACTIVITY_CATEGORIES, type ActivityCategory } from "@/modules/experience/activity-categories";
import type { ActivityEntry } from "@/modules/experience/activity";
import { t } from "@/modules/experience/text";
import styles from "@/modules/experience/ui/experience.module.css";
import { dateTime } from "@/modules/experience/ui/format";
import { useUrlLocale } from "@/ui/useUrlLocale";

/** CTL-2: who did what, and when. */
export default function ActivityPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const [category, setCategory] = useState<ActivityCategory | "all">("all");
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");

  useEffect(() => {
    let current = true;
    setState("loading");
    (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/activity?locale=${locale}${category === "all" ? "" : `&category=${category}`}`);
        if (!current) return;
        if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
        if (!response.ok) throw new Error();
        setEntries((await response.json() as { entries: ActivityEntry[] }).entries);
        setState("ready");
      } catch { if (current) setState("error"); }
    })();
    return () => { current = false; };
  }, [businessId, locale, category]);

  return (
    <section className={styles.page} aria-labelledby="activity-title">
      <header><h1 id="activity-title">{t(locale, "activity.title")}</h1><p className={styles.intro}>{t(locale, "activity.intro")}</p></header>
      <div className={styles.filters} role="group" aria-label={t(locale, "activity.show")}>
        {(["all", ...ACTIVITY_CATEGORIES] as const).map((name) => <button key={name} type="button" className={`${styles.filter} ${category === name ? styles.filterOn : ""}`} aria-pressed={category === name} onClick={() => setCategory(name)}>{t(locale, `activity.filters.${name}`)}</button>)}
      </div>
      {state === "loading" && <p role="status">{t(locale, "common.loading")}</p>}
      {state === "forbidden" && <p className={styles.problem} role="alert">{t(locale, "common.forbidden")}</p>}
      {state === "error" && <p className={styles.problem} role="alert">{t(locale, "common.loadError")}</p>}
      {state === "ready" && entries && (entries.length === 0 ? <p className={styles.muted}>{t(locale, "activity.empty")}</p> : (
        <ul className={styles.list}>{entries.map((entry) => (
          <li className={styles.item} key={entry.id} data-testid="activity-entry" data-category={entry.category}>
            <p className={styles.title}>{entry.label}</p>
            <p className={styles.muted}>{entry.actor} · <time dateTime={entry.at}>{dateTime(entry.at, locale)}</time></p>
          </li>))}</ul>))}
    </section>
  );
}
