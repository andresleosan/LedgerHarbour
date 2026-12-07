import type { ReactNode } from "react";

export interface BadgeProps {
  tone: "positive" | "negative" | "warning" | "neutral";
  children: ReactNode;
  /** Optional hook for the platform status wrapper, which keeps its data-status attribute. */
  dataStatus?: string;
}

export function Badge({ tone, children, dataStatus }: BadgeProps) {
  return <span className={`lh-badge lh-badge-${tone}`} data-status={dataStatus}>{children}</span>;
}
