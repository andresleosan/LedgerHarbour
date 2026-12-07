"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import { t } from "@/modules/experience/text";
import { humanLabel } from "@/ui/labels/human-label";
import { Button, ButtonLink, Notice, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";
import styles from "@/ui/entry/entry.module.css";

type Result = { businessId: string; role: "accountant" | "viewer" };
type Preview =
  | { state: "loading" }
  | { state: "unavailable" }
  | { state: "invalid"; code: string }
  | { state: "ready"; businessName: string; role: "accountant" | "viewer"; emailMatches: boolean; email: string };

/** Errors after which accepting again cannot work, so the person is offered the way out instead. */
const dead = new Set(["INVITATION_NOT_FOUND", "INVITATION_EXPIRED", "INVITATION_REVOKED", "INVITATION_USED", "ALREADY_MEMBER"]);

function AcceptInvitation() {
  const { locale, hrefFor } = useUrlLocale();
  const token = useSearchParams().get("token") ?? "";
  const copy = messages[locale].onboarding.invitation;
  const [preview, setPreview] = useState<Preview>({ state: "loading" });
  const [result, setResult] = useState<Result | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (token === "") return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/invitations/accept?token=${encodeURIComponent(token)}`);
        if (!response.ok) throw new Error("preview failed");
        const body = await response.json() as { valid: boolean; code?: string; businessName?: string; role?: "accountant" | "viewer"; emailMatches?: boolean; email?: string };
        if (cancelled) return;
        if (body.valid && body.businessName && body.role) {
          setPreview({ state: "ready", businessName: body.businessName, role: body.role, emailMatches: Boolean(body.emailMatches), email: body.email ?? "" });
        } else if (!body.valid && body.code) {
          setPreview({ state: "invalid", code: body.code });
        } else {
          setPreview({ state: "unavailable" });
        }
      } catch {
        // The accept request below still reports any problem, as it did before the preview existed.
        if (!cancelled) setPreview({ state: "unavailable" });
      }
    })();
    return () => { cancelled = true; };
  }, [token]);

  const accept = async () => {
    setBusy(true); setErrorCode(null);
    try {
      const response = await fetch("/api/invitations/accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
      const body = await response.json() as Result & { error?: { code?: string } };
      if (!response.ok) { setErrorCode(body.error?.code ?? "GENERIC"); return; }
      setResult(body);
    } catch { setErrorCode("GENERIC"); } finally { setBusy(false); }
  };

  const errorText = (code: string) => t(locale, `members.accept.errors.${code}`);
  const businessName = preview.state === "ready" ? preview.businessName : null;
  const fallback = preview.state === "unavailable";
  const toPortfolio = <ButtonLink href={hrefFor("/portfolio")} variant="secondary">{copy.toPortfolio}</ButtonLink>;

  let body;
  if (result) {
    body = (
      <>
        <Notice tone="success">{businessName ? copy.done.replace("{business}", businessName) : t(locale, "members.accept.done")}</Notice>
        <div className="lh-actions">
          <ButtonLink href={hrefFor(`/business/${result.businessId}`)} variant="primary">
            {businessName ? copy.open.replace("{business}", businessName) : t(locale, "members.accept.open")}
          </ButtonLink>
        </div>
      </>
    );
  } else if (token === "") {
    body = <Notice tone="warning">{copy.missingToken}</Notice>;
  } else if (preview.state === "loading") {
    body = <p className={styles.acceptLine}>{copy.checking}</p>;
  } else if (preview.state === "invalid") {
    body = (
      <>
        <Notice tone="error">{errorText(preview.code)}</Notice>
        <div className="lh-actions">{toPortfolio}</div>
      </>
    );
  } else {
    const ready = preview.state === "ready" ? preview : null;
    body = (
      <>
        {ready ? (
          <div className={styles.acceptLines}>
            <p className={styles.acceptLead}>{copy.previewLine.replace("{business}", ready.businessName).replace("{role}", humanLabel("role", ready.role, locale))}</p>
            <p className={styles.acceptLine}>{copy.roleNote}</p>
            <p className={styles.acceptLine}>{copy.signedInAs.replace("{email}", ready.email)}</p>
          </div>
        ) : null}
        {ready && !ready.emailMatches ? (
          <>
            <Notice tone="warning">{copy.mismatch}</Notice>
            <div className="lh-actions">{toPortfolio}</div>
          </>
        ) : (
          <>
            {errorCode ? <Notice tone="error">{errorText(errorCode)}</Notice> : null}
            <div className="lh-actions">
              {errorCode && dead.has(errorCode) ? toPortfolio : (
                <Button variant="primary" busy={busy} busyLabel={copy.busy} onClick={() => void accept()}>{copy.button}</Button>
              )}
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <div className={styles.acceptPage}>
      <PageHeader title={copy.title} description={fallback ? copy.intro : undefined} />
      <section className={`lh-card ${styles.acceptCard}`}>{body}</section>
    </div>
  );
}

export default function AcceptInvitationPage() {
  return <Suspense><AcceptInvitation /></Suspense>;
}
