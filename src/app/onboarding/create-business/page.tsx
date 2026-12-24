"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { messages } from "@/i18n/config";
import { Button, ButtonLink, Field, Notice, PageHeader, TextInput, focusFirstInvalid } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";
import styles from "../onboarding.module.css";

type BusinessResponse = { id: string; name: string; status: "pending" | "active" | "suspended" | "rejected" };
type ErrorPayload = { error?: { code?: string } };
type ErrorTarget = "field" | "notice";

function errorFor(code: string | undefined, copy: typeof messages.en.onboarding): { text: string; target: ErrorTarget } {
  if (code === "INVALID_BUSINESS_NAME") return { text: copy.invalidName, target: "field" };
  if (code === "BUSINESS_REQUEST_DUPLICATE") return { text: copy.duplicateBusinessName, target: "field" };
  if (code === "REPOSITORY_CONFLICT") return { text: copy.conflictError, target: "notice" };
  return { text: copy.genericError, target: "notice" };
}

export default function CreateBusinessPage() {
  const { locale, hrefFor } = useUrlLocale();
  const [name, setName] = useState("");
  const [result, setResult] = useState<BusinessResponse | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [noticeError, setNoticeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const copy = messages[locale].onboarding;

  // After a request is sent, focus moves to "Back to start" so a keyboard or screen reader user lands on the next step.
  useEffect(() => {
    if (result) resultRef.current?.querySelector<HTMLElement>("a")?.focus();
  }, [result]);

  const showFieldError = (text: string) => {
    flushSync(() => setFieldError(text));
    if (formRef.current) focusFirstInvalid(formRef.current);
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFieldError(null);
    setNoticeError(null);
    if (!name.trim()) {
      showFieldError(copy.invalidName);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/businesses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const payload = await response.json() as BusinessResponse & ErrorPayload;
      if (!response.ok) {
        const failure = errorFor(payload.error?.code, copy);
        if (failure.target === "field") showFieldError(failure.text);
        else setNoticeError(failure.text);
        return;
      }
      setResult(payload);
      setName("");
    } catch {
      setNoticeError(copy.networkError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.stack}>
      <PageHeader
        title={copy.createTitle}
        description={copy.createDescription}
        back={{ href: hrefFor("/onboarding"), label: copy.title }}
      />
      <div className="lh-card">
        {result ? (
          <div className={styles.result} ref={resultRef}>
            <Notice tone="success" title={copy.createdTitle}>
              {copy.created.replace("{name}", result.name)}
              {/* Not shown and not read out; other specs still read the new id from here until they use the response. */}
              <span hidden data-testid="business-id">{result.id}</span>
            </Notice>
            <div className="lh-actions">
              <ButtonLink href={hrefFor("/onboarding")} variant="primary">{copy.backToStart}</ButtonLink>
              <Button variant="secondary" onClick={() => { setResult(null); setNoticeError(null); setFieldError(null); }}>
                {copy.createAnother}
              </Button>
            </div>
          </div>
        ) : (
          <form ref={formRef} method="post" className={styles.form} onSubmit={submit} noValidate>
            <Field label={copy.businessNameLabel} hint={copy.businessNameHint} error={fieldError}>
              {(control) => (
                <TextInput
                  {...control}
                  name="businessName"
                  autoComplete="organization"
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
            {noticeError ? <Notice tone="error">{noticeError}</Notice> : null}
            <div className={styles.submit}>
              <Button type="submit" variant="primary" busy={busy} busyLabel={copy.creating}>{copy.createButton}</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
