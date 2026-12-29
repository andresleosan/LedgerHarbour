"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { messages } from "@/i18n/config";
import { Button, ButtonLink, Field, Notice, PageHeader, TextInput, focusFirstInvalid } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";
import styles from "../onboarding.module.css";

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
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [noticeError, setNoticeError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const copy = messages[locale].onboarding;

  const showFieldError = (text: string) => {
    flushSync(() => setFieldError(text));
    if (formRef.current) focusFirstInvalid(formRef.current);
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFieldError(null);
    setNoticeError(null);
    setSignedOut(false);
    if (!name.trim()) {
      showFieldError(copy.invalidName);
      return;
    }
    setBusy(true);
    let leaving = false;
    try {
      const response = await fetch("/api/businesses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        const payload = await response.json() as ErrorPayload;
        if (payload.error?.code === "IDENTITY_REQUIRED") { setSignedOut(true); return; }
        const failure = errorFor(payload.error?.code, copy);
        if (failure.target === "field") showFieldError(failure.text);
        else setNoticeError(failure.text);
        return;
      }
      // Read to the end, so the connection is free for the next page.
      await response.text();
      // The start page says it is waiting. The button stays busy until it opens.
      leaving = true;
      router.push(hrefFor("/onboarding"));
    } catch {
      setNoticeError(copy.networkError);
    } finally {
      if (!leaving) setBusy(false);
    }
  };

  return (
    <div className="lh-page">
      <PageHeader
        title={copy.createTitle}
        description={copy.createDescription}
        back={{ href: hrefFor("/onboarding"), label: copy.title }}
      />
      <form ref={formRef} method="post" className="lh-form lh-measure" onSubmit={submit} noValidate>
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
        {signedOut ? <Notice tone="error" action={<ButtonLink href={hrefFor("/login")}>{copy.signInAgain}</ButtonLink>}>{copy.signedOut}</Notice> : null}
        {noticeError ? <Notice tone="error">{noticeError}</Notice> : null}
        <div className={styles.submit}>
          <Button type="submit" variant="primary" busy={busy} busyLabel={copy.creating}>{copy.createButton}</Button>
        </div>
      </form>
    </div>
  );
}
