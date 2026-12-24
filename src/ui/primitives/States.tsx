import type { ReactNode } from "react";

export interface EmptyStateProps { title: string; body: string; action?: ReactNode }
export interface LoadingStateProps { label: string; rows?: number; /** One of several parts of a page that has already said it is loading. */ quiet?: boolean } // default 3 skeleton rows
export interface ErrorStateProps { title: string; body: string; retry?: { label: string; onClick: () => void }; /** A way out when trying again does not help: a plain link, so the page is loaded afresh. */ exit?: { label: string; href: string }; /** Route-level errors replace the page, so they carry its h1. */ headingLevel?: 1 | 2 }

export function EmptyState({ title, body, action }: EmptyStateProps) {
  return (
    <div className="lh-empty">
      <h2 className="lh-empty-title">{title}</h2>
      <p className="lh-empty-body">{body}</p>
      {action ? <div className="lh-empty-action">{action}</div> : null}
    </div>
  );
}

export function LoadingState({ label, rows = 3, quiet }: LoadingStateProps) {
  return (
    <div className="lh-loading" role={quiet ? undefined : "status"} aria-live={quiet ? undefined : "polite"}>
      <span className="sr-only">{label}</span>
      <div className="lh-skeleton lh-skeleton-wide" aria-hidden="true" />
      {Array.from({ length: rows }, (_, index) => <div className="lh-skeleton lh-skeleton-row" key={index} aria-hidden="true" />)}
    </div>
  );
}

export function ErrorState({ title, body, retry, exit, headingLevel = 2 }: ErrorStateProps) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <div className="lh-error" role="alert">
      <Heading className={`lh-error-title${headingLevel === 1 ? " lh-error-heading-1" : ""}`}>{title}</Heading>
      <p className="lh-error-body">{body}</p>
      {retry || exit ? (
        <div className="lh-actions">
          {retry ? <button type="button" className="lh-button lh-button-primary" onClick={retry.onClick}>{retry.label}</button> : null}
          {exit ? <a className="lh-button lh-button-secondary" href={exit.href}>{exit.label}</a> : null}
        </div>
      ) : null}
    </div>
  );
}
