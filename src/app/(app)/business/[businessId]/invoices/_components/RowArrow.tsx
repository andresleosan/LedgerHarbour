import styles from "./invoice-rows.module.css";

/** The whole line opens something: said by one arrow, not by a button on each line. */
export function RowArrow() {
  return <svg className={styles.arrow} width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
