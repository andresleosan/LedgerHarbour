import type { CSSProperties } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { ButtonLink } from "@/ui/primitives";

import styles from "./hero.module.css";

type LandingCopy = (typeof messages)["en"]["landing"];

type HeroProps = {
  copy: LandingCopy;
  locale: SupportedLocale;
};

function indexStyle(i: number): CSSProperties {
  return { "--i": i } as CSSProperties;
}

export default function Hero({ copy, locale }: HeroProps) {
  const words = copy.heroTitle.split(" ").filter((word) => word.length > 0);

  return (
    <section aria-labelledby="hero-title" className={styles.hero}>
      <div className={styles.inner}>
        <div className={styles.copy}>
          <p className={styles.eyebrow}>{copy.eyebrow}</p>
          <h1 id="hero-title" className={styles.title}>
            <span className="sr-only">{copy.heroTitle}</span>
            <span aria-hidden="true">
              {words.map((word, i) => (
                <span key={`${word}-${i}`}>
                  <span className={styles.word}>
                    <span className={styles.wordInner} style={indexStyle(i)}>
                      {word}
                    </span>
                  </span>
                  {i < words.length - 1 ? " " : null}
                </span>
              ))}
            </span>
          </h1>
          <p className={styles.description}>{copy.heroDescription}</p>
          <div className={`lh-actions ${styles.actions}`}>
            <ButtonLink href={`/login?locale=${locale}`} variant="primary">
              {copy.primaryAction}
            </ButtonLink>
            <ButtonLink href={`/register?locale=${locale}`} variant="secondary">
              {copy.secondaryAction}
            </ButtonLink>
          </div>
        </div>

        <div className={styles.visual} aria-hidden="true">
          <div className={styles.sheet}>
            <div className={styles.sheetHead}>
              <span className={styles.sheetTitle}>{copy.flowTitle}</span>
              <span className={styles.status}>
                <span className={styles.dot} />
                {copy.active}
              </span>
            </div>

            <div className={styles.row} style={indexStyle(0)}>
              <div className={styles.rowText}>
                <span className={styles.rowLabel}>{copy.received}</span>
                <span className={styles.rowDetail}>{copy.receivedFile}</span>
              </div>
              <span className={styles.rowState}>
                <svg className={styles.check} viewBox="0 0 16 16" width="16" height="16" focusable="false">
                  <path d="M3 8.5l3.2 3.2L13 4.8" pathLength={1} />
                </svg>
              </span>
            </div>

            <div className={`${styles.row} ${styles.rowRead}`} style={indexStyle(1)}>
              <span className={styles.sweep} />
              <div className={styles.rowText}>
                <span className={styles.rowLabel}>{copy.ocrProposes}</span>
                <span className={styles.rowDetail}>{copy.ocrDetails}</span>
              </div>
              <span className={`${styles.rowState} ${styles.readState}`}>{copy.readChip}</span>
            </div>

            <div className={styles.row} style={indexStyle(2)}>
              <div className={styles.rowText}>
                <span className={styles.rowLabel}>{copy.readyToReview}</span>
                <span className={styles.rowDetail}>{copy.pendingDecision}</span>
              </div>
              <span className={styles.rowState}>
                <span className={styles.marker}>1</span>
              </span>
            </div>

            <div className={styles.sheetFoot}>
              <span className={styles.footLabel}>{copy.activeBusiness}</span>
              <span className={styles.footValue}>{copy.businessName}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
