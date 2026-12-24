/** The «›» at the end of a row that leads somewhere. */
export function RowChevron({ className }: { className?: string }) {
  return <svg className={className ? `lh-row-chevron ${className}` : "lh-row-chevron"} width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
