"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { use, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { ACTIVITY_CATEGORIES, type ActivityCategory } from "@/modules/experience/activity-categories";
import type { ActivityEntry } from "@/modules/experience/activity";
import { t } from "@/modules/experience/text";
import { localeHref } from "@/modules/experience/ui/format";
import { formatDate } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Badge, Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, PageHeader, Select } from "@/ui/primitives";
import { RowChevron } from "@/ui/RowChevron";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { totalText } from "../invoices/_components/invoice-text";
import styles from "./activity.module.css";

const CAP = 200;
const JERSEY_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });
const JERSEY_TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const timeOf = (iso: string) => JERSEY_TIME.format(new Date(iso));
/** The hour in Jersey of a moment within one day. */
const hourOf = (iso: string) => timeOf(iso).slice(0, 2);
const sameSubject = (a: ActivityEntry, b: ActivityEntry) => a.subject?.path === b.subject?.path && a.subject?.name === b.subject?.name;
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
        // Read to the end even when it is late: an answer nobody reads keeps its connection taken.
        if (!current) { await response.arrayBuffer(); return; }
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
  const days: Array<{ day: string; runs: ActivityEntry[][] }> = [];
  for (const entry of entries ?? []) {
    const day = dayOf(entry.at);
    const last = days[days.length - 1];
    const run = last?.day === day ? last.runs[last.runs.length - 1] : undefined;
    const first = run?.[0];
    // A run of entries that all say the same is one row with its count: approving fifty invoices is one thing to read.
    // About different things, only within the same hour.
    if (run && first && !entry.automatic && !first.automatic && first.label === entry.label && first.actor === entry.actor
      && (run.every((other) => sameSubject(other, entry)) || hourOf(first.at) === hourOf(entry.at))) run.push(entry);
    else if (last?.day === day) last.runs.push([entry]);
    else days.push({ day, runs: [[entry]] });
  }
  const heading = (day: string) => day === today ? t(locale, "activity.today") : day === yesterday ? t(locale, "activity.yesterday") : formatDate(day, locale);

  const time = (entry: ActivityEntry) => <time dateTime={entry.at}>{timeOf(entry.at)}</time>;
  const subjectLink = (entry: ActivityEntry) => entry.subject ? <Link className={styles.subject} href={localeHref(`/business/${businessId}${entry.subject.path}`, locale)}>{[entry.subject.name, totalText(entry.subject)].filter(Boolean).join(", ")}</Link> : null;
  const badge = (entry: ActivityEntry) => entry.automatic ? <> <Badge tone="neutral">{t(locale, "activity.automatic")}</Badge></> : null;

  /** What it was about first; without that, what happened. */
  const single = (entry: ActivityEntry) => (
    <div className={styles.line}>
      <p className={styles.title}>{subjectLink(entry) ?? entry.label}{badge(entry)}</p>
      {entry.subject ? <p className={styles.what}>{entry.label}</p> : null}
      <p className={styles.who}>{entry.actor} · {time(entry)}</p>
    </div>
  );
  const many = (run: ActivityEntry[]) => {
    const [first] = run;
    const about = run.every((entry) => sameSubject(entry, first));
    return (
      <>
        <details className={styles.group}>
          <summary>
            <span className={styles.line}>
              <span className={styles.title}>{t(locale, "activity.times", { label: first.label.replace(/\.$/, ""), count: run.length })}</span>
              <span className={styles.who}>{first.actor} · {time(first)}</span>
            </span>
            <RowChevron />
          </summary>
          <ul className={styles.inside}>
            {run.map((entry) => <li key={entry.id}>{(about ? null : subjectLink(entry)) ?? <span>{entry.label}</span>}<span className={styles.who}>{time(entry)}</span></li>)}
          </ul>
        </details>
        {about ? subjectLink(first) : null}
      </>
    );
  };

  return (
    <div className="lh-page">
      <PageHeader title={t(locale, "activity.title")} description={t(locale, "activity.intro")} />
      <div className={styles.filter}>
        <Field label={t(locale, "activity.show")}>
          {(control) => <Select {...control} value={category} onChange={(event) => choose(event.target.value)}>{(["all", ...ACTIVITY_CATEGORIES] as const).map((name) => <option key={name} value={name}>{labelFrom(filters, name, filters.other)}</option>)}</Select>}
        </Field>
      </div>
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
                {group.runs.map((run) => (
                  <li className={styles.entry} key={run[0].id} data-testid="activity-entry" data-category={run[0].category} data-automatic={run[0].automatic ? "true" : undefined}>
                    {run.length === 1 ? single(run[0]) : many(run)}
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
