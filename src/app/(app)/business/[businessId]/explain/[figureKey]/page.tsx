"use client";

import { use, useEffect, useState } from "react";

import type { Explanation } from "@/modules/experience/explain";
import { t } from "@/modules/experience/text";
import styles from "@/modules/experience/ui/experience.module.css";
import { longDate } from "@/modules/experience/ui/format";
import { useUrlLocale } from "@/ui/useUrlLocale";

/** EXP-3: one sentence on how a figure was worked out, and the official page the rule comes from. */
export default function ExplainPage({ params }: { params: Promise<{ businessId: string; figureKey: string }> }) {
  const { businessId, figureKey } = use(params);
  const { locale } = useUrlLocale();
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");

  useEffect(() => {
    (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/explain/${figureKey}?locale=${locale}`);
        if (response.status === 404 || response.status === 403) { setState("missing"); return; }
        if (!response.ok) throw new Error();
        setExplanation(await response.json() as Explanation);
        setState("ready");
      } catch { setState("error"); }
    })();
  }, [businessId, figureKey, locale]);

  return (
    <section className={styles.page} aria-labelledby="explain-title">
      <header><h1 id="explain-title">{t(locale, "explain.title")}</h1></header>
      {state === "loading" && <p role="status">{t(locale, "common.loading")}</p>}
      {state === "missing" && <p className={styles.problem} role="alert">{t(locale, "explain.notFound")}</p>}
      {state === "error" && <p className={styles.problem} role="alert">{t(locale, "common.loadError")}</p>}
      {state === "ready" && explanation && <>
        <section className={styles.card}>
          <p className={styles.sentence} data-testid="explain-sentence">{explanation.sentence}</p>
          <div><a className={`${styles.button} ${styles.buttonPrimary}`} href={explanation.sourceUrl} target="_blank" rel="noopener noreferrer">{t(locale, "explain.source")}</a></div>
        </section>
        <section className={styles.card} aria-labelledby="rules-title">
          <h2 id="rules-title">{t(locale, "explain.rules")}</h2>
          <ul className={styles.list}>{explanation.rules.map((rule) => (
            <li className={styles.item} key={rule.name}>
              <p className={styles.title}>{rule.name}</p>
              <dl className={styles.facts}>
                <div><dt>{t(locale, "explain.value")}</dt><dd>{rule.value}</dd></div>
                <div><dt>{t(locale, "explain.from")}</dt><dd>{longDate(rule.validFrom, locale)}</dd></div>
                <div><dt>{t(locale, "explain.readOn")}</dt><dd>{longDate(rule.readOn, locale)}</dd></div>
              </dl>
              <div><a className={styles.link} href={rule.sourceUrl} target="_blank" rel="noopener noreferrer">{t(locale, "explain.source")}</a></div>
            </li>))}</ul>
        </section>
        <p className={styles.muted}>{t(locale, "explain.notAdvice")}</p>
      </>}
    </section>
  );
}
