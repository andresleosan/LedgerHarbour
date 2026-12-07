"use client";

import { use, useEffect, useState } from "react";

import type { InboxView } from "@/modules/experience/inbox";
import type { Stop } from "@/modules/experience/boundaries";
import type { QuestionAnswer, StatementQuestion } from "@/modules/experience/questions";
import { t } from "@/modules/experience/text";
import { InboxItemCard } from "@/modules/experience/ui/InboxItemCard";
import { QuestionCard } from "@/modules/experience/ui/QuestionCard";
import styles from "@/modules/experience/ui/experience.module.css";
import { localeHref } from "@/modules/experience/ui/format";
import { useUrlLocale } from "@/ui/useUrlLocale";

type Data = InboxView & { stops: Stop[] };

/** EXP-1, EXP-2 and EXP-6: one list of everything that needs the owner, bank lines as questions, and where the app stops. */
export default function InboxPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const load = async () => {
    try {
      const response = await fetch(`/api/businesses/${businessId}/inbox?locale=${locale}`);
      if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      setData(await response.json() as Data);
      setState("ready");
    } catch { setState("error"); }
  };
  useEffect(() => { void load(); }, [businessId, locale]);

  const answer = async (question: StatementQuestion, chosen: QuestionAnswer) => {
    setBusy(true); setMessage(null);
    const confirmation = chosen.kind === "heading" ? { movementId: question.movementId, heading: chosen.headingId } : { movementId: question.movementId, source: chosen.source, itemId: chosen.itemId };
    try {
      const response = await fetch(`/api/businesses/${businessId}/bank/suggestions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmations: [confirmation] }) });
      const results = response.ok ? await response.json() as Array<{ ok: boolean }> : [];
      if (!response.ok || !results[0]?.ok) { setMessage({ kind: "error", text: t(locale, "inbox.saveError") }); return; }
      setMessage({ kind: "ok", text: t(locale, "inbox.saved") });
      await load();
    } catch { setMessage({ kind: "error", text: t(locale, "inbox.saveError") }); } finally { setBusy(false); }
  };

  return (
    <section className={styles.page} aria-labelledby="inbox-title">
      <header><h1 id="inbox-title">{t(locale, "inbox.title")}</h1><p className={styles.intro}>{t(locale, "inbox.intro")}</p></header>
      {state === "loading" && <p role="status">{t(locale, "common.loading")}</p>}
      {state === "forbidden" && <p className={styles.problem} role="alert">{t(locale, "common.forbidden")}</p>}
      {state === "error" && <p className={styles.problem} role="alert">{t(locale, "common.loadError")} <button className={styles.button} type="button" onClick={() => { setState("loading"); void load(); }}>{t(locale, "common.retry")}</button></p>}
      {message && <p className={message.kind === "ok" ? styles.notice : styles.problem} role={message.kind === "ok" ? "status" : "alert"}>{message.text}</p>}
      {state === "ready" && data && <>
        {data.unavailableSources > 0 && <p className={styles.problem} role="status">{t(locale, data.unavailableSources === 1 ? "inbox.unavailable" : "inbox.unavailableMany", { count: data.unavailableSources })}</p>}
        {data.questions.length > 0 && <section className={styles.card} aria-labelledby="questions-title">
          <h2 id="questions-title">{t(locale, "inbox.questionsTitle")}</h2>
          <p className={styles.muted}>{t(locale, "inbox.questionsIntro")}</p>
          <ul className={styles.list}>{data.questions.map((question) => <QuestionCard key={question.movementId} question={question} locale={locale} businessId={businessId} busy={busy} onAnswer={(asked, chosen) => void answer(asked, chosen)} />)}</ul>
          {data.moreQuestions > 0 && <p className={styles.muted}>{t(locale, "inbox.more", { count: data.moreQuestions })} <a className={styles.link} href={localeHref(`/business/${businessId}/movements`, locale)}>{t(locale, "inbox.seeAll")}</a></p>}
        </section>}
        {data.items.length === 0 && data.questions.length === 0 ? <section className={styles.card}><h2>{t(locale, "inbox.empty")}</h2><p className={styles.muted}>{t(locale, "inbox.emptyHint")}</p></section>
          : data.items.length > 0 && <ul className={styles.list} aria-label={t(locale, "inbox.title")}>{data.items.map((item) => <InboxItemCard key={item.id} item={item} locale={locale} />)}</ul>}
        <section className={styles.card} aria-labelledby="stops-title">
          <h2 id="stops-title">{t(locale, "stops.title")}</h2>
          <p className={styles.muted}>{t(locale, "stops.intro")}</p>
          <ul className={styles.list}>{data.stops.map((stop) => <li className={styles.item} key={stop.topic}><p className={styles.title}>{stop.title}</p><p className={styles.muted}>{stop.body}</p><div className={styles.answers}><a className={styles.button} href={stop.guidanceUrl} target="_blank" rel="noopener noreferrer">{t(locale, "stops.official")}</a><a className={styles.button} href={stop.handoffHref.startsWith("/api/") ? stop.handoffHref : localeHref(stop.handoffHref, locale)}>{t(locale, "stops.handoff")}</a></div></li>)}</ul>
          <p className={styles.muted}>{t(locale, "stops.note")}</p>
        </section>
      </>}
    </section>
  );
}
