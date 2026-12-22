"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { use, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { ACTIVITY_CATEGORIES, type ActivityCategory } from "@/modules/experience/activity-categories";
import type { ActivityEntry } from "@/modules/experience/activity";
import { t } from "@/modules/experience/text";
import { dateTime, localeHref } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/home.module.css";
import { formatDate } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Badge, Button, ButtonLink, Chips, EmptyState, ErrorState, LoadingState, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

const CAP = 200;
const JERSEY_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });
const dayOf = (iso: string) => JERSEY_DAY.format(new Date(iso));

/** CTL-2: who did what, and when. */
export default function ActivityPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const router = useRouter();
  const pathname = usePathname();
  const queryCategory = useSearchParams().get("category");
  const category: ActivityCategory | "all" = (ACTIVITY_CATEGORIES as readonly string[]).includes(queryCategory ?? "") ? queryCategory as ActivityCategory : "all";
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [reloading, setReloading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setReloading(true);
    (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/activity?locale=${locale}${category === "all" ? "" : `&category=${category}`}`);
        if (!current) return;
        if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
        if (!response.ok) throw new Error();
        setEntries((await response.json() as { entries: ActivityEntry[] }).entries);
        setState("ready");
      } catch { if (current) setState("error"); } finally { if (current) setReloading(false); }
    })();
    return () => { current = false; };
  }, [businessId, locale, category, attempt]);

  const choose = (value: string) => router.replace(localeHref(value === "all" ? pathname : `${pathname}?category=${value}`, locale));
  const filters = messages[locale].experience.activity.filters as Record<string, string>;
  const today = dayOf(new Date().toISOString());
  const yesterday = dayOf(new Date(Date.now() - 86_400_000).toISOString());
  const days: Array<{ day: string; entries: ActivityEntry[] }> = [];
  for (const entry of entries ?? []) {
    const day = dayOf(entry.at);
    const last = days[days.length - 1];
    if (last?.day === day) last.entries.push(entry); else days.push({ day, entries: [entry] });
  }
  const heading = (day: string) => day === today ? t(locale, "activity.today") : day === yesterday ? t(locale, "activity.yesterday") : formatDate(day, locale);

  return (
    <div className={`${styles.page} ${styles.narrow}`}>
      <PageHeader title={t(locale, "activity.title")} description={t(locale, "activity.intro")} />
      <Chips label={t(locale, "activity.show")} value={category} onChange={choose} options={(["all", ...ACTIVITY_CATEGORIES] as const).map((name) => ({ value: name, label: labelFrom(filters, name, filters.other) }))} />
      {state === "loading" && <LoadingState label={t(locale, "activity.loading")} />}
      {state === "error" && <ErrorState title={t(locale, "common.loadErrorTitle")} body={t(locale, "common.loadErrorBody")} retry={{ label: t(locale, "common.retry"), onClick: () => { setState("loading"); setAttempt((value) => value + 1); } }} />}
      {state === "forbidden" && <EmptyState title={t(locale, "common.forbiddenTitle")} body={t(locale, "common.forbiddenBody")} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}`, locale)}>{t(locale, "common.toHome")}</ButtonLink>} />}
      {state === "ready" && entries && (entries.length === 0 ? (
        category === "all"
          ? <EmptyState title={t(locale, "activity.emptyTitle")} body={t(locale, "activity.emptyBody")} />
          : <EmptyState title={t(locale, "activity.emptyFilterTitle")} body={t(locale, "activity.emptyFilterBody")} action={<Button variant="secondary" onClick={() => choose("all")}>{t(locale, "activity.showAll")}</Button>} />
      ) : (
        <div className={`${styles.stack} ${styles.busy}`} aria-busy={reloading || undefined}>
          {entries.length >= CAP && <p className={styles.muted}>{t(locale, "activity.capped")}</p>}
          {days.map((group) => (
            <section key={group.day}>
              <h2 className={styles.dayHeading}>{heading(group.day)}</h2>
              <ul className={`lh-card ${styles.entries}`}>
                {group.entries.map((entry) => (
                  <li className={styles.entry} key={entry.id} data-testid="activity-entry" data-category={entry.category} data-automatic={entry.automatic ? "true" : undefined}>
                    <p className={styles.entryTitle}>{entry.label}{entry.automatic ? <> <Badge tone="neutral">{t(locale, "activity.automatic")}</Badge></> : null}</p>
                    <p className={styles.muted}>{entry.actor} · <time dateTime={entry.at}>{dateTime(entry.at, locale)}</time></p>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ))}
    </div>
  );
}
