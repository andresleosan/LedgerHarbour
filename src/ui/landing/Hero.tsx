import { messages, type SupportedLocale } from "@/i18n/config";
import { ButtonLink } from "@/ui/primitives";

import styles from "./hero.module.css";

type LandingCopy = (typeof messages)["en"]["landing"];

type HeroProps = {
  copy: LandingCopy;
  locale: SupportedLocale;
};

export default function Hero({ copy, locale }: HeroProps) {
  return (
    <section aria-labelledby="hero-title" className={styles.hero}>
      <div className={styles.inner}>
        <div className={styles.copy}>
          <p className={styles.eyebrow}>{copy.eyebrow}</p>
          <h1 id="hero-title" className={styles.title}>{copy.heroTitle}</h1>
          <p className={styles.description}>{copy.heroDescription}</p>
          <div className={`lh-actions ${styles.actions}`}>
            <ButtonLink href={`/register?locale=${locale}`} variant="primary">{copy.primaryAction}</ButtonLink>
          </div>
          <p className={styles.note}>{copy.checkNote}</p>
        </div>

        <div className={styles.visual} aria-hidden="true">
          <div className={styles.sheet}>
            <div className={styles.sheetHead}>
              <span className={styles.sheetTitle}>{copy.example.title}</span>
            </div>
            {copy.example.rows.map((row) => (
              <div className={styles.row} key={row.title}>
                <div className={styles.rowText}>
                  <span className={styles.rowLabel}>{row.title}</span>
                  <span className={styles.rowDetail}>{row.detail}</span>
                </div>
                <span className={`${styles.rowState} ${styles.readState}`}>{row.state}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
