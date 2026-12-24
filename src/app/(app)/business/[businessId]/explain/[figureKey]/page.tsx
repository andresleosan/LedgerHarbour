"use client";

import { use, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import type { Explanation } from "@/modules/experience/explain";
import { t } from "@/modules/experience/text";
import { localeHref } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/home.module.css";
import { ruleTitle, ruleValue } from "@/modules/experience/ui/rule-display";
import { decoded as readable } from "@/modules/shared/decoded";
import { formatDate } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { ButtonLink, EmptyState, ErrorState, LoadingState, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

/** The page a figure lives on, taken from the key's area; anything else goes back to the dashboard. */
function backTarget(area: string, businessId: string, locale: "en" | "es") {
  const m = messages[locale];
  if (area === "gst") return { href: `/business/${businessId}/gst`, label: m.gst.nav.gst };
  if (area === "yearend") return { href: `/business/${businessId}/year-end`, label: m.yearend.nav.yearEnd };
  if (area === "payroll") return { href: `/business/${businessId}/payroll`, label: m.payroll.nav.payroll };
  return { href: `/business/${businessId}`, label: m.ui.shell.nav.home };
}

/** EXP-3: one sentence on how a figure was worked out, and the official page the rule comes from. */
export default function ExplainPage({ params }: { params: Promise<{ businessId: string; figureKey: string }> }) {
  const { businessId, figureKey } = use(params);
  const { locale } = useUrlLocale();
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/explain/${figureKey}?locale=${locale}`);
        if (!current) return;
        if (response.status === 404 || response.status === 403) { setState("missing"); return; }
        if (!response.ok) throw new Error();
        setExplanation(await response.json() as Explanation);
        setState("ready");
      } catch { if (current) setState("error"); }
    })();
    return () => { current = false; };
  }, [businessId, figureKey, locale, attempt]);

  const decoded = readable(figureKey);
  const area = explanation?.area ?? decoded.split(".")[0];
  const back = backTarget(area, businessId, locale);
  const names = messages[locale].experience.explain.figureNames as Record<string, string>;
  const description = labelFrom(names, decoded.replace(/\./g, "_"), "");

  return (
    <div className={`${styles.page} ${styles.narrow}`}>
      <PageHeader title={t(locale, "explain.title")} description={description || undefined} back={{ href: localeHref(back.href, locale), label: back.label }} />
      {state === "loading" && <LoadingState label={t(locale, "explain.loading")} />}
      {state === "missing" && <EmptyState title={t(locale, "explain.notFoundTitle")} body={t(locale, "explain.notFound")} action={<ButtonLink variant="primary" href={localeHref(back.href, locale)}>{back.label}</ButtonLink>} />}
      {state === "error" && <ErrorState title={t(locale, "common.loadErrorTitle")} body={t(locale, "common.loadErrorBody")} retry={{ label: t(locale, "common.retry"), onClick: () => { setState("loading"); setAttempt((value) => value + 1); } }} />}
      {state === "ready" && explanation && (
        <>
          <section className="lh-card">
            <p className={styles.sentence} data-testid="explain-sentence">{explanation.sentence}</p>
            <ButtonLink variant="primary" external href={explanation.sourceUrl}>{t(locale, "explain.source")}</ButtonLink>
          </section>
          <section className="lh-card" aria-labelledby="rules-title">
            <div className={styles.stack}>
              <h2 className={styles.sectionTitle} id="rules-title">{t(locale, "explain.rules")}</h2>
              <ul className={styles.list}>
                {explanation.rules.map((rule) => (
                  <li className="lh-inset" key={rule.name}>
                    <div className={styles.stack}>
                      <h3 className={styles.itemTitle}>{ruleTitle(rule.name, locale)}</h3>
                      <dl className={styles.ruleFacts}>
                        <dt>{t(locale, "explain.value")}</dt><dd>{ruleValue(rule.value, locale)}</dd>
                        <dt>{t(locale, "explain.from")}</dt><dd>{formatDate(rule.validFrom, locale)}</dd>
                        <dt>{t(locale, "explain.readOn")}</dt><dd>{formatDate(rule.readOn, locale)}</dd>
                      </dl>
                      <div><ButtonLink variant="quiet" external href={rule.sourceUrl}>{t(locale, "explain.ruleSource")}</ButtonLink></div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
          <p className={styles.muted}>{t(locale, "explain.notAdvice")}</p>
        </>
      )}
    </div>
  );
}
