"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";

import type { InboxView } from "@/modules/experience/inbox";
import { MOST_URGENT } from "@/modules/experience/inbox";
import type { Stop } from "@/modules/experience/boundaries";
import type { QuestionAnswer, StatementQuestion } from "@/modules/experience/questions";
import { t } from "@/modules/experience/text";
import { InboxItemCard } from "@/modules/experience/ui/InboxItemCard";
import { QuestionCard } from "@/modules/experience/ui/QuestionCard";
import { localeHref } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/home.module.css";
import { Button, ButtonLink, EmptyState, ErrorState, LoadingState, Notice, PageHeader, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

type Data = InboxView & { stops: Stop[] };
type FocusTarget = { index: number } | null;

const QUESTIONS_SHOWN = 2;

/** EXP-1, EXP-2 and EXP-6: one list of everything that needs the owner, bank lines as questions, and where the app stops. */
export default function InboxPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [reloading, setReloading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ movementId: string; text: string } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [lastAnswered, setLastAnswered] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const focusAfterLoad = useRef<FocusTarget>(null);
  const restTitle = useRef<HTMLHeadingElement>(null);
  const emptyBox = useRef<HTMLDivElement>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const response = await fetch(`/api/businesses/${businessId}/inbox?locale=${locale}`);
      if (mine !== latest.current) return;
      if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      setData(await response.json() as Data);
      setState("ready");
    } catch { if (mine === latest.current) setState("error"); } finally { if (mine === latest.current) setReloading(false); }
  }, [businessId, locale]);
  useEffect(() => { void load(); }, [load]);

  // After an answer, focus goes to the question that now stands where the answered one stood.
  useEffect(() => {
    const target = focusAfterLoad.current;
    if (!target || !data || reloading) return;
    focusAfterLoad.current = null;
    const buttons = [...(root.current?.querySelectorAll<HTMLElement>('[data-testid="statement-question"]') ?? [])];
    const next = buttons[Math.min(target.index, buttons.length - 1)];
    const control = next?.querySelector<HTMLElement>("button:not([disabled])");
    if (control) { control.focus(); return; }
    (restTitle.current ?? emptyBox.current)?.focus();
  }, [data, reloading]);

  const answer = async (question: StatementQuestion, chosen: QuestionAnswer) => {
    setBusy(true); setFailed(null);
    const index = data?.questions.findIndex((candidate) => candidate.movementId === question.movementId) ?? 0;
    const confirmation = chosen.kind === "heading" ? { movementId: question.movementId, heading: chosen.headingId } : { movementId: question.movementId, source: chosen.source, itemId: chosen.itemId };
    try {
      const response = await fetch(`/api/businesses/${businessId}/bank/suggestions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmations: [confirmation] }) });
      const results = response.ok ? await response.json() as Array<{ ok: boolean }> : [];
      if (!response.ok || !results[0]?.ok) { setFailed({ movementId: question.movementId, text: t(locale, response.status === 403 ? "inbox.notAllowed" : "inbox.saveError") }); return; }
      toast.show({ message: t(locale, chosen.kind === "heading" ? "inbox.savedAs" : "inbox.savedMatch", { label: chosen.label }) });
      focusAfterLoad.current = { index: Math.max(index, 0) };
      setLastAnswered(data?.questions.length === 1);
      setReloading(true);
      await load();
    } catch { setFailed({ movementId: question.movementId, text: t(locale, "inbox.saveError") }); } finally { setBusy(false); }
  };

  const retry = () => { setState("loading"); void load(); };
  const urgent = data?.items.filter((item) => item.urgency === MOST_URGENT) ?? [];
  const rest = data?.items.filter((item) => item.urgency !== MOST_URGENT) ?? [];
  const questions = data?.questions ?? [];
  const hidden = showAll ? 0 : Math.max(questions.length - QUESTIONS_SHOWN, 0);
  const shown = hidden > 0 ? questions.slice(0, QUESTIONS_SHOWN) : questions;
  const nothing = data !== null && data.items.length === 0 && data.questions.length === 0 && data.unavailableSources === 0;

  return (
    <div className={styles.page} ref={root}>
      <PageHeader title={t(locale, "inbox.title")} description={t(locale, "inbox.intro")} />
      {state === "loading" && <LoadingState label={t(locale, "inbox.loading")} />}
      {state === "error" && <ErrorState title={t(locale, "common.loadErrorTitle")} body={t(locale, "common.loadErrorBody")} retry={{ label: t(locale, "common.retry"), onClick: retry }} />}
      {state === "forbidden" && <EmptyState title={t(locale, "common.forbiddenTitle")} body={t(locale, "common.forbiddenBody")} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}`, locale)}>{t(locale, "common.toHome")}</ButtonLink>} />}
      {state === "ready" && data && (
        <>
          {data.unavailableSources > 0 && <Notice tone="warning">{t(locale, data.unavailableSources === 1 ? "inbox.unavailable" : "inbox.unavailableMany", { count: data.unavailableSources })}</Notice>}
          <div className={`${styles.page} ${styles.busy}`} aria-busy={reloading || undefined}>
            {urgent.length > 0 && (
              <section className={styles.stack} aria-labelledby="urgent-title">
                <h2 className={styles.sectionTitle} id="urgent-title">{t(locale, "inbox.urgentTitle")}</h2>
                <ul className={styles.list} aria-label={t(locale, "inbox.urgentList")}>{urgent.map((item) => <InboxItemCard key={item.id} item={item} locale={locale} />)}</ul>
              </section>
            )}
            {questions.length > 0 && (
              <section className="lh-card" aria-labelledby="questions-title">
                <div className={styles.stack}>
                  <h2 className={styles.sectionTitle} id="questions-title">{t(locale, "inbox.questionsTitle")}</h2>
                  <p className={styles.muted}>{t(locale, "inbox.questionsIntro")}</p>
                  <ul className={styles.list}>{shown.map((question) => <QuestionCard key={question.movementId} question={question} locale={locale} businessId={businessId} busy={busy} error={failed?.movementId === question.movementId ? failed.text : null} onAnswer={(asked, chosen) => void answer(asked, chosen)} />)}</ul>
                  {hidden > 0 && <Button variant="secondary" fullWidth onClick={() => setShowAll(true)}>{hidden === 1 ? t(locale, "inbox.showMoreOne") : t(locale, "inbox.showMore", { count: hidden })}</Button>}
                  {data.moreQuestions > 0 && <p className={styles.muted}>{t(locale, data.moreQuestions === 1 ? "inbox.moreOne" : "inbox.more", { count: data.moreQuestions })} <ButtonLink variant="quiet" href={localeHref(`/business/${businessId}/movements/review`, locale)}>{t(locale, "inbox.seeAll")}</ButtonLink></p>}
                </div>
              </section>
            )}
            {rest.length > 0 && (
              <section className={styles.stack}>
                {urgent.length > 0 && <h2 className={styles.sectionTitle} ref={restTitle} tabIndex={-1}>{t(locale, "inbox.restTitle")}</h2>}
                <ul className={styles.list} aria-label={t(locale, "inbox.title")}>{rest.map((item) => <InboxItemCard key={item.id} item={item} locale={locale} />)}</ul>
              </section>
            )}
            {nothing && <div ref={emptyBox} tabIndex={-1}><EmptyState title={t(locale, "inbox.empty")} body={t(locale, "inbox.emptyHint")} /></div>}
            {lastAnswered && questions.length === 0 && <p className="sr-only" role="status">{t(locale, "inbox.emptyAfterAnswers")}</p>}
          </div>
          <section className="lh-card" aria-labelledby="stops-title">
            <div className={styles.stack}>
              <h2 className={styles.sectionTitle} id="stops-title">{t(locale, "stops.title")}</h2>
              <p className={styles.muted}>{t(locale, "stops.intro")}</p>
              <ul className={styles.stopGrid}>
                {data.stops.map((stop) => (
                  <li className="lh-inset" key={stop.topic}>
                    <div className={styles.stack}>
                      <h3 className={styles.itemTitle}>{stop.title}</h3>
                      <p className={styles.text}>{stop.body}</p>
                      <div className={styles.stopLinks}>
                        <ButtonLink external href={stop.guidanceUrl}>{t(locale, "stops.official")}</ButtonLink>
                        {stop.handoffHref.startsWith("/api/")
                          ? <ButtonLink href={stop.handoffHref} download>{t(locale, "stops.handoffDownload")}</ButtonLink>
                          : <ButtonLink href={localeHref(stop.handoffHref, locale)}>{t(locale, "stops.handoff")}</ButtonLink>}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <p className={styles.muted}>{t(locale, "stops.note")}</p>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
