import type { CSSProperties } from "react";
import { messages, type SupportedLocale } from "@/i18n/config";
import styles from "./capabilities.module.css";

type LandingCopy = (typeof messages)["en"]["landing"];

type CapabilitiesProps = {
  copy: LandingCopy;
  locale: SupportedLocale;
};

export default function Capabilities({ copy, locale }: CapabilitiesProps) {
  return (
    <section
      id="capacidades"
      aria-labelledby="capabilities-title"
      className={styles.section}
      lang={locale}
    >
      <div className={styles.inner}>
        <h2 id="capabilities-title" className={styles.heading}>
          {copy.capabilitiesHeading}
        </h2>
        <ul className={styles.list}>
          {copy.capabilities.map((capability, index) => (
            <li
              key={capability.title}
              className={styles.row}
              style={{ "--i": index } as CSSProperties}
            >
              <h3 className={styles.title}>{capability.title}</h3>
              <p className={styles.description}>{capability.description}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
