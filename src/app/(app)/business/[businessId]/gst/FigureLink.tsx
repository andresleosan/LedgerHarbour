"use client";

import Link from "next/link";
import { useEffect, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";

import { messages, type SupportedLocale } from "@/i18n/config";
import { FIGURE_KEYS, type Explanation } from "@/modules/experience/explain";
import { t } from "@/modules/experience/text";
import { localeHref } from "@/modules/experience/ui/format";
import { formatMoney } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Button, ButtonLink, LoadingState, Notice, Sheet } from "@/ui/primitives";

import styles from "../calendar/compact.module.css";
import own from "./FigureLink.module.css";

/** An amount that opens how it was worked out, over the page. A screen reader hears the amount, then what the link does and for which figure. */
export function FigureLink({ businessId, figureKey, pence, locale, context }: { businessId: string; figureKey: string; pence: number; locale: SupportedLocale; context?: string }) {
  // Once opened the sheet stays in the page: taken away on closing, the focus could not go back to the amount.
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  if (!FIGURE_KEYS.includes(figureKey)) return <>{formatMoney(pence)}</>;
  const href = localeHref(`/business/${businessId}/explain/${encodeURIComponent(figureKey)}`, locale);
  const names = messages[locale].experience.explain.figureNames as Record<string, string>;
  const show = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setMounted(true);
    setOpen(true);
  };
  return (
    <>
      <Link className={styles.amountLink} href={href} aria-haspopup="dialog" onClick={show}>
        {formatMoney(pence)}<span className="sr-only">. {t(locale, "explain.link")}{context ? `: ${context}` : ""}</span>
      </Link>
      {mounted ? createPortal(
        <Sheet open={open} onClose={() => setOpen(false)} title={context || labelFrom(names, figureKey.replace(/\./g, "_"), t(locale, "explain.title"))}>
          <Explained businessId={businessId} figureKey={figureKey} pence={pence} locale={locale} href={href} />
        </Sheet>,
        document.body,
      ) : null}
    </>
  );
}

function Explained({ businessId, figureKey, pence, locale, href }: { businessId: string; figureKey: string; pence: number; locale: SupportedLocale; href: string }) {
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/explain/${encodeURIComponent(figureKey)}?locale=${locale}`);
        if (!response.ok) throw new Error();
        const body = await response.json() as Explanation;
        if (current) setExplanation(body);
      } catch { if (current) setFailed(true); }
    })();
    return () => { current = false; };
  }, [businessId, figureKey, locale, attempt]);

  return (
    <div className={styles.stack}>
      <p className={own.amount}>{formatMoney(pence)}</p>
      {explanation ? (
        <>
          <p>{explanation.sentence}</p>
          <p className={styles.muted}>{t(locale, "explain.notAdvice")}</p>
          <div className="lh-actions">
            <ButtonLink variant="secondary" href={href}>{t(locale, "explain.seeRule")}</ButtonLink>
            <ButtonLink variant="quiet" external href={explanation.sourceUrl}>{t(locale, "explain.source")}</ButtonLink>
          </div>
        </>
      ) : failed ? (
        <>
          <Notice tone="error">{t(locale, "common.loadErrorBody")}</Notice>
          <div><Button onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>{t(locale, "common.retry")}</Button></div>
        </>
      ) : <LoadingState label={t(locale, "explain.loading")} rows={2} />}
    </div>
  );
}
