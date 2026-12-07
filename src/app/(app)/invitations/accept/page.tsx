"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";

import { t } from "@/modules/experience/text";
import styles from "@/modules/experience/ui/experience.module.css";
import { localeHref } from "@/modules/experience/ui/format";
import { useUrlLocale } from "@/ui/useUrlLocale";

type Result = { businessId: string; role: "accountant" | "viewer" };

function AcceptInvitation() {
  const { locale } = useUrlLocale();
  const token = useSearchParams().get("token") ?? "";
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const accept = async () => {
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/invitations/accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
      const body = await response.json() as Result & { error?: { code?: string } };
      if (!response.ok) { setError(t(locale, `members.accept.errors.${body.error?.code ?? "GENERIC"}`)); return; }
      setResult(body);
    } catch { setError(t(locale, "members.accept.errors.GENERIC")); } finally { setBusy(false); }
  };

  return (
    <section className={styles.page} aria-labelledby="accept-title">
      <header><h1 id="accept-title">{t(locale, "members.accept.title")}</h1></header>
      <section className={styles.card}>
        {result ? <>
          <p className={styles.notice} role="status">{t(locale, "members.accept.done")}</p>
          <div><a className={`${styles.button} ${styles.buttonPrimary}`} href={localeHref(`/business/${result.businessId}`, locale)}>{t(locale, "members.accept.open")}</a></div>
        </> : <>
          <p className={styles.muted}>{t(locale, "members.accept.intro")}</p>
          {error && <p className={styles.problem} role="alert">{error}</p>}
          <div><button className={`${styles.button} ${styles.buttonPrimary}`} type="button" disabled={busy || token === ""} onClick={() => void accept()}>{t(locale, "members.accept.button")}</button></div>
        </>}
      </section>
    </section>
  );
}

export default function AcceptInvitationPage() {
  return <Suspense><AcceptInvitation /></Suspense>;
}
