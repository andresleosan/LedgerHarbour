"use client";

import { use, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import type { Explanation } from "@/modules/experience/explain";
import { t } from "@/modules/experience/text";
import { localeHref } from "@/modules/experience/ui/format";
import { ruleTitle, ruleValue } from "@/modules/experience/ui/rule-display";
import { decoded as readable } from "@/modules/shared/decoded";
import { formatDate } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { ButtonLink, EmptyState, ErrorState, LoadingState, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "./explain.module.css";

/** When something is due says nothing about how a figure was worked out. */
const DATE_RULES: ReadonlySet<string> = new Set(["gst.return_due", "employer.return_due_days", "tax.self_employed_payment_dates"]);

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
        // Read to the end even when it is late: an answer nobody reads keeps its connection taken.
        if (!current) { await response.arrayBuffer(); return; }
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
  const rules = explanation?.rules.filter((rule) => !DATE_RULES.has(rule.name)) ?? [];
  const description = labelFrom(names, decoded.replace(/\./g, "_"), "");

  return (
    <div className="lh-page">
      <PageHeader title={t(locale, "explain.title")} description={description || undefined} back={{ href: localeHref(back.href, locale), label: back.label }} />
      {state === "loading" && <LoadingState label={t(locale, "explain.loading")} />}
      {state === "missing" && <EmptyState title={t(locale, "explain.notFoundTitle")} />}
      {state === "error" && <ErrorState title={t(locale, "common.loadErrorTitle")} body={t(locale, "common.loadErrorBody")} retry={{ label: t(locale, "common.retry"), onClick: () => { setState("loading"); setAttempt((value) => value + 1); } }} />}
      {state === "ready" && explanation && (
        <>
          <section className="lh-card lh-measure">
            <p className={styles.sentence} data-testid="explain-sentence">{explanation.sentence}</p>
            <ButtonLink variant="quiet" external href={explanation.sourceUrl}>{t(locale, "explain.source")}</ButtonLink>
          </section>
          {rules.length > 0 ? (
            <section className="lh-card lh-measure" aria-labelledby="rules-title">
              <h2 className={styles.title} id="rules-title">{t(locale, "explain.rules")}</h2>
              <ul className={styles.rules}>
                {rules.map((rule) => (
                  <li key={rule.name}>
                    <h3 className={styles.name}>{ruleTitle(rule.name, locale)}</h3>
                    <dl className={styles.facts}>
                      <dt>{t(locale, "explain.value")}</dt><dd>{ruleValue(rule.value, locale)}</dd>
                      <dt>{t(locale, "explain.from")}</dt><dd>{formatDate(rule.validFrom, locale)}</dd>
                      <dt>{t(locale, "explain.readOn")}</dt><dd>{formatDate(rule.readOn, locale)}</dd>
                    </dl>
                    <div><ButtonLink variant="quiet" external href={rule.sourceUrl}>{t(locale, "explain.ruleSource")}</ButtonLink></div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <p className={styles.muted}>{t(locale, "explain.notAdvice")}</p>
        </>
      )}
    </div>
  );
}
