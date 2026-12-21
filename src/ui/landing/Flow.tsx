import { messages, type SupportedLocale } from "@/i18n/config";

import styles from "./flow.module.css";

type LandingCopy = (typeof messages)["en"]["landing"];

type FlowProps = {
  copy: LandingCopy;
  locale: SupportedLocale;
};

export default function Flow({ copy, locale }: FlowProps) {
  const steps = [
    { title: copy.received, detail: copy.receivedFile, figure: true },
    { title: copy.ocrProposes, detail: copy.ocrDetails, figure: false },
    { title: copy.readyToReview, detail: copy.pendingDecision, figure: false },
  ];

  return (
    <section
      id="flujo"
      aria-labelledby="flow-title"
      className={styles.section}
      lang={locale}
    >
      <div className={styles.inner}>
        <div className={styles.intro}>
          <h2 id="flow-title" className={styles.title}>
            {copy.flowHeading}
          </h2>
          <p className={styles.description}>{copy.flowDescription}</p>
        </div>
        <ol aria-label={copy.flowAriaLabel} className={styles.list}>
          {steps.map((step) => (
            <li key={step.title} className={styles.step}>
              <span aria-hidden="true" className={styles.marker} />
              <h3 className={styles.stepTitle}>{step.title}</h3>
              <p
                className={
                  step.figure
                    ? `${styles.detail} ${styles.figure}`
                    : styles.detail
                }
              >
                {step.detail}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
