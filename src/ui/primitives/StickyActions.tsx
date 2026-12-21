import type { ReactNode } from "react";

import styles from "./capture.module.css";

export interface StickyActionsProps {
  children: ReactNode;
  /** Shown under the buttons, for example a quiet "Finish later". */
  footer?: ReactNode;
  label?: string;
}

/**
 * The action bar at the bottom of a step, within thumb reach: it sticks above the tab bar (and the home indicator),
 * takes its own room in the page so it never hides content, and flows with the page when the window is short.
 * One primary action and at most one secondary.
 */
export function StickyActions({ children, footer, label }: StickyActionsProps) {
  return (
    <div className={`${styles.sticky} lh-sticky-actions`} role={label ? "group" : undefined} aria-label={label}>
      <div className={styles.stickyRow}>{children}</div>
      {footer ? <div className={styles.guidedLater}>{footer}</div> : null}
    </div>
  );
}
