import type { ReactNode } from "react";

export interface EmptyStateProps { title: string; body: string; action?: ReactNode }
export interface LoadingStateProps { label: string; rows?: number }              // default 3 skeleton rows
export interface ErrorStateProps { title: string; body: string; retry?: { label: string; onClick: () => void }; /** Route-level errors replace the page, so they carry its h1. */ headingLevel?: 1 | 2 }

export function EmptyState({ title, body, action }: EmptyStateProps) {
  return (
    <div className="lh-empty">
      <h2 className="lh-empty-title">{title}</h2>
      <p className="lh-empty-body">{body}</p>
      {action ? <div className="lh-empty-action">{action}</div> : null}
    </div>
  );
}

export function LoadingState({ label, rows = 3 }: LoadingStateProps) {
  return (
    <div className="lh-loading" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className="lh-skeleton lh-skeleton-wide" aria-hidden="true" />
      {Array.from({ length: rows }, (_, index) => <div className="lh-skeleton lh-skeleton-row" key={index} aria-hidden="true" />)}
    </div>
  );
}

export function ErrorState({ title, body, retry, headingLevel = 2 }: ErrorStateProps) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <div className="lh-error" role="alert">
      <Heading className={`lh-error-title${headingLevel === 1 ? " lh-error-heading-1" : ""}`}>{title}</Heading>
      <p className="lh-error-body">{body}</p>
      {retry ? <button type="button" className="lh-button lh-button-primary" onClick={retry.onClick}>{retry.label}</button> : null}
    </div>
  );
}
