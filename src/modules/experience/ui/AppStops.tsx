"use client";

import { useState } from "react";

import type { SupportedLocale } from "../../../i18n/config";
import { Button, ButtonLink } from "../../../ui/primitives/Button";
import { LoadingState } from "../../../ui/primitives/States";
import type { Stop } from "../boundaries";
import { t } from "../text";
import { localeHref } from "./format";
import styles from "./home.module.css";

/** EXP-6: where the app stops, folded and asked for only when it is opened. */
export function AppStops({ businessId, locale }: { businessId: string; locale: SupportedLocale }) {
  const [stops, setStops] = useState<Stop[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setFailed(false);
    setLoading(true);
    try {
      const response = await fetch(`/api/businesses/${businessId}/inbox?view=stops&locale=${locale}`);
      if (!response.ok) throw new Error();
      setStops((await response.json() as { stops: Stop[] }).stops);
    } catch { setFailed(true); } finally { setLoading(false); }
  };
  return (
    <details className="lh-disclosure" data-testid="app-stops" onToggle={(event) => { if (event.currentTarget.open && stops === null) void load(); }}>
      <summary>{t(locale, "stops.title")}</summary>
      <div className={styles.stack}>
        <p className={styles.muted}>{t(locale, "stops.intro")}</p>
        {failed ? <p className={styles.muted} role="alert">{t(locale, "common.loadError")} <Button variant="quiet" onClick={() => void load()}>{t(locale, "common.retry")}</Button></p> : null}
        {loading ? <LoadingState label={t(locale, "common.loading")} rows={2} /> : null}
        {stops ? (
          <ul className={styles.stopGrid}>
            {stops.map((stop) => (
              <li className={styles.tight} key={stop.topic}>
                <h3 className={styles.taskTitle}>{stop.title}</h3>
                <p className={styles.text}>{stop.body}</p>
                <div className={styles.stopLinks}>
                  <ButtonLink external href={stop.guidanceUrl}>{t(locale, "stops.official")}</ButtonLink>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {stops ? (
          <div className={styles.stopLinks}>
            {[...new Set(stops.map((stop) => stop.handoffHref))].map((href) => href.startsWith("/api/")
              ? <ButtonLink key={href} href={href} download>{t(locale, "stops.handoffDownload")}</ButtonLink>
              : <ButtonLink key={href} href={localeHref(href, locale)}>{t(locale, "stops.handoff")}</ButtonLink>)}
          </div>
        ) : null}
        <p className={styles.muted}>{t(locale, "stops.note")}</p>
      </div>
    </details>
  );
}
