"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import { signOutToInvitationAction } from "@/app/onboarding/actions";
import { messages } from "@/i18n/config";
import { signOutFirebase } from "@/modules/auth/sign-out";
import { t } from "@/modules/experience/text";
import { humanLabel } from "@/ui/labels/human-label";
import { Button, ButtonLink, Notice, PageHeader } from "@/ui/primitives";
import { useOnboardingFirebaseConfig } from "@/ui/OnboardingFirebaseConfigProvider";
import { forgetTab } from "@/ui/shell/tab-memory";
import { useUrlLocale } from "@/ui/useUrlLocale";
import styles from "@/ui/entry/entry.module.css";

type Preview =
  | { state: "loading" }
  | { state: "unavailable" }
  | { state: "invalid"; code: string }
  | { state: "ready"; businessName: string; role: "accountant" | "viewer"; emailMatches: boolean; email: string };

/** Errors after which accepting again cannot work, so the page says the link does not work. */
const dead = new Set(["INVITATION_NOT_FOUND", "INVITATION_EXPIRED", "INVITATION_REVOKED", "INVITATION_USED", "ALREADY_MEMBER"]);

export default function AcceptInvitation() {
  const { locale } = useUrlLocale();
  const firebaseConfig = useOnboardingFirebaseConfig();
  const token = useSearchParams().get("token") ?? "";
  const copy = messages[locale].onboarding.invitation;
  const [preview, setPreview] = useState<Preview>({ state: "loading" });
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
    let leaving = false;
    try {
      const response = await fetch("/api/invitations/accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
      const body = await response.json() as { businessId: string; error?: { code?: string } };
      if (!response.ok) {
        const code = body.error?.code ?? "GENERIC";
        if (dead.has(code)) setPreview({ state: "invalid", code });
        else setErrorCode(code);
        return;
      }
      leaving = true;
      // A whole page load on purpose: the shell around this page read the businesses before this one was in the list.
      window.location.assign(`/business/${body.businessId}?locale=${locale}`);
    } catch { setErrorCode("GENERIC"); } finally { if (!leaving) setBusy(false); }
  };

  /** Same order as OnboardingSignOut; the action comes back to this invitation through the sign-in page. */
  const switchAccount = async () => {
    setBusy(true);
    forgetTab();
    try {
      await signOutFirebase(firebaseConfig);
    } finally {
      await signOutToInvitationAction(token, locale);
    }
  };

  const errorText = (code: string) => t(locale, `members.accept.errors.${code}`);
  const broken = token === "" || preview.state === "invalid";
  const switchButton = <Button variant="primary" busy={busy} onClick={() => void switchAccount()}>{copy.switchAccount}</Button>;

  let body;
  if (token === "") {
    body = <Notice tone="warning">{copy.missingToken}</Notice>;
  } else if (preview.state === "loading") {
    body = <p className={styles.acceptLine}>{copy.checking}</p>;
  } else if (preview.state === "invalid") {
    body = (
      <>
        <Notice tone="error">{errorText(preview.code)}</Notice>
        {preview.code === "INVITATION_USED" || preview.code === "ALREADY_MEMBER" ? (
          <div className="lh-actions"><ButtonLink href={`/portfolio?locale=${locale}`} variant="secondary">{copy.toPortfolio}</ButtonLink></div>
        ) : null}
      </>
    );
  } else {
    const ready = preview.state === "ready" ? preview : null;
    const otherAddress = ready ? !ready.emailMatches : errorCode === "INVITATION_EMAIL_MISMATCH";
    body = (
      <>
        {ready ? (
          <div className={styles.acceptLines}>
            <p className={styles.acceptLead}>{copy.previewLine.replace("{business}", ready.businessName).replace("{role}", humanLabel("role", ready.role, locale))}</p>
            <p className={styles.acceptLine}>{copy.roleNote}</p>
            <p className={styles.acceptLine}>{copy.signedInAs.replace("{email}", ready.email)}</p>
          </div>
        ) : null}
        {otherAddress ? <Notice tone="warning">{copy.mismatch}</Notice> : errorCode ? <Notice tone="error">{errorText(errorCode)}</Notice> : null}
        <div className="lh-actions">
          {otherAddress ? switchButton : <Button variant="primary" busy={busy} busyLabel={copy.busy} onClick={() => void accept()}>{copy.button}</Button>}
        </div>
      </>
    );
  }

  return (
    <div className="lh-page">
      <PageHeader title={broken ? copy.brokenTitle : copy.title} description={token !== "" && preview.state === "unavailable" ? copy.intro : undefined} />
      <section className={`lh-card lh-measure ${styles.acceptCard}`}>{body}</section>
    </div>
  );
}
