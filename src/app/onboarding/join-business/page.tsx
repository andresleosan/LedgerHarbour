"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { messages } from "@/i18n/config";
import { humanLabel } from "@/ui/labels/human-label";
import { Button, ButtonLink, EmptyState, Field, Notice, PageHeader, Row, Rows, TextInput, focusFirstInvalid } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";
import styles from "../onboarding.module.css";

type BusinessSummary = { id: string; name: string; isActive: boolean };
type RequestStatus = "pending" | "approved" | "rejected" | "unavailable";
type JoinRequestSummary = { status: RequestStatus };
type ErrorPayload = { error?: { code?: string } };

function messageForError(code: string | undefined, copy: typeof messages.en.onboarding): string {
  if (code === "INVALID_SEARCH_QUERY") return copy.invalidSearch;
  if (code === "INVALID_REQUEST_ROLE") return copy.invalidRole;
  if (code === "INACTIVE_BUSINESS") return copy.businessUnavailable;
  if (code === "MEMBERSHIP_ALREADY_EXISTS") return copy.alreadyMember;
  if (code === "PENDING_JOIN_REQUEST_EXISTS") return copy.pendingStatus;
  if (code === "REPOSITORY_CONFLICT") return copy.conflictError;
  return copy.genericError;
}

export default function JoinBusinessPage() {
  const { locale, hrefFor } = useUrlLocale();
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState<string | null>(null);
  const [results, setResults] = useState<BusinessSummary[]>([]);
  const [requestStates, setRequestStates] = useState<Record<string, RequestStatus | undefined>>({});
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [noticeError, setNoticeError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const copy = messages[locale].onboarding;

  const showError = (code: string | undefined) => {
    if (code === "IDENTITY_REQUIRED") setSignedOut(true);
    else setNoticeError(messageForError(code, copy));
  };

  const search = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNoticeError(null); setSignedOut(false); setFieldError(null); setStatus(null); setResults([]); setSearched(null);
    const trimmed = query.trim();
    if (!trimmed) {
      flushSync(() => setFieldError(copy.invalidSearch));
      if (formRef.current) focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/businesses/search?q=${encodeURIComponent(query)}`);
      const payload = await response.json() as BusinessSummary[] & ErrorPayload;
      if (!response.ok) { showError(payload.error?.code); return; }
      const statuses = await Promise.all(payload.map(async (result) => {
        try {
          const statusResponse = await fetch(`/api/businesses/${result.id}/join-requests?mine=true`);
          if (!statusResponse.ok) return [result.id, "unavailable"] as const;
          const requests = await statusResponse.json() as JoinRequestSummary[];
          return [result.id, requests.at(-1)?.status] as const;
        } catch {
          return [result.id, "unavailable"] as const;
        }
      }));
      // The rows appear only once every state is known, so a button never shows and then disappears.
      setRequestStates(Object.fromEntries(statuses));
      setResults(payload);
      setSearched(trimmed);
    } catch { setNoticeError(copy.networkError); } finally { setBusy(false); }
  };

  const request = async (business: BusinessSummary) => {
    setNoticeError(null); setSignedOut(false); setStatus(null); setBusy(true);
    try {
      const response = await fetch(`/api/businesses/${business.id}/join-requests`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestedRole: "administrator" }) });
      const payload = await response.json() as ErrorPayload;
      if (!response.ok) { showError(payload.error?.code); return; }
      setRequestStates((current) => ({ ...current, [business.id]: "pending" }));
      setStatus(copy.requestSubmitted.replace("{name}", business.name));
    } catch { setNoticeError(copy.networkError); } finally { setBusy(false); }
  };

  const countText = searched === null || results.length === 0
    ? ""
    : results.length === 1 ? copy.resultsCountOne : copy.resultsCount.replace("{count}", String(results.length));

  return (
    <div className="lh-page">
      <PageHeader
        title={copy.joinTitle}
        description={copy.joinDescription.replace("{role}", humanLabel("role", "administrator", locale))}
        back={{ href: hrefFor("/onboarding"), label: copy.title }}
      />
      <form ref={formRef} method="post" className={styles.searchRow} onSubmit={search} noValidate>
        <Field label={copy.searchLabel} error={fieldError}>
          {(control) => (
            <TextInput
              {...control}
              name="businessSearch"
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
        </Field>
        <div className={styles.submit}>
          <Button type="submit" variant="primary" busy={busy} busyLabel={copy.searching}>{copy.searchButton}</Button>
        </div>
      </form>
      {signedOut ? <Notice tone="error" action={<ButtonLink href={hrefFor("/login")}>{copy.signInAgain}</ButtonLink>}>{copy.signedOut}</Notice> : null}
      {noticeError ? <Notice tone="error">{noticeError}</Notice> : null}
      {status ? <Notice tone="success">{status}</Notice> : null}
      <p className="sr-only" aria-live="polite">{countText}</p>
      {searched !== null && results.length === 0 ? (
        // Under three letters only a whole name is found.
        searched.length < 3 ? <EmptyState title={copy.shortSearch} /> : <EmptyState title={copy.noResultsTitle} body={copy.noResults} />
      ) : null}
      {results.length > 0 ? (
        <Rows label={copy.joinTitle}>
          {results.map((result) => {
            const requestState = requestStates[result.id];
            const stateLabel = requestState === "pending" ? copy.pendingStatus : requestState === "rejected" ? copy.rejectedStatus : requestState === "approved" ? copy.approvedStatus : requestState === "unavailable" ? copy.historyUnavailable : null;
            const canRequest = requestState === undefined || requestState === "rejected";
            return (
              <Row
                key={result.id}
                title={result.name}
                detail={stateLabel ? <span className="result-state">{stateLabel}</span> : undefined}
                action={canRequest ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void request(result)}>
                    {requestState === "rejected" ? copy.reapplyButton : copy.requestButton}
                  </Button>
                ) : undefined}
              />
            );
          })}
        </Rows>
      ) : null}
    </div>
  );
}
