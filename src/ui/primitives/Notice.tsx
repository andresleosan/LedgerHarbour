import type { ReactNode } from "react";

export interface NoticeProps { tone: "error" | "success" | "warning" | "info"; title?: string; children: ReactNode; action?: ReactNode }

export const ICONS: Record<NoticeProps["tone"], string> = {
  error: "M12 3l10 18H2zM12 10v5M12 18v.01",
  success: "M12 21a9 9 0 100-18 9 9 0 000 18zM8 12.5l3 3 5-6",
  warning: "M12 3l10 18H2zM12 10v5M12 18v.01",
  info: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v6M12 7.5v.01",
};

export function Notice({ tone, title, children, action }: NoticeProps) {
  return (
    <div className={`lh-notice lh-notice-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <svg className="lh-notice-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={ICONS[tone]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <div className="lh-notice-body">
        {title ? <strong className="lh-notice-title">{title}</strong> : null}
        {children}
      </div>
      {action ? <div className="lh-notice-action">{action}</div> : null}
    </div>
  );
}
