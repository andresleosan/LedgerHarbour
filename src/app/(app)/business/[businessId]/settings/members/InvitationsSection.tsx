"use client";

import { useEffect, useState } from "react";

import type { SupportedLocale } from "@/i18n/config";
import type { InvitationView } from "@/modules/experience/invitations";
import { longDate } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/experience.module.css";
import { t } from "@/modules/experience/text";

type Created = { link: string | null; path: string; invitation: InvitationView };

/** CTL-1: the owner invites an accountant or a viewer, sees who is waiting, and downloads the archive (CTL-4). */
export default function InvitationsSection({ businessId, locale, onChanged }: { businessId: string; locale: SupportedLocale; onChanged(): void }) {
  const api = `/api/businesses/${businessId}/invitations`;
  const [invitations, setInvitations] = useState<InvitationView[] | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"accountant" | "viewer">("accountant");
  const [created, setCreated] = useState<Created | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const response = await fetch(api);
      // Only the owner may invite: for anyone else the section stays out of the way.
      if (!response.ok) { setInvitations(null); return; }
      setInvitations((await response.json() as { invitations: InvitationView[] }).invitations);
    } catch { setInvitations(null); }
  };
  useEffect(() => { void load(); }, [businessId]);

  const invite = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setMessage(null); setCreated(null);
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, role }) });
      if (!response.ok) { setMessage({ kind: "error", text: t(locale, "members.error") }); return; }
      setCreated(await response.json() as Created);
      setEmail("");
      await load();
    } catch { setMessage({ kind: "error", text: t(locale, "members.error") }); } finally { setBusy(false); }
  };

  const withdraw = async (invitation: InvitationView) => {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(`${api}/${encodeURIComponent(invitation.id)}`, { method: "DELETE" });
      setMessage(response.ok ? { kind: "ok", text: t(locale, "members.withdrawn") } : { kind: "error", text: t(locale, "members.error") });
      await load(); onChanged();
    } catch { setMessage({ kind: "error", text: t(locale, "members.error") }); } finally { setBusy(false); }
  };

  if (invitations === null) return null;
  // With no configured address the server returns only the path; the owner's own browser completes it.
  const shownLink = created ? (created.link ?? `${window.location.origin}${created.path}`) : null;
  return (
    <section className={styles.card} aria-labelledby="invite-title">
      <h2 id="invite-title">{t(locale, "members.invite")}</h2>
      <p className={styles.muted}>{t(locale, "members.intro")}</p>
      <form className={styles.form} onSubmit={(event) => void invite(event)}>
        <label>{t(locale, "members.email")}<input type="email" required autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <label>{t(locale, "members.role")}
          <select value={role} onChange={(event) => setRole(event.target.value as "accountant" | "viewer")}>
            <option value="accountant">{t(locale, "members.roles.accountant")}</option>
            <option value="viewer">{t(locale, "members.roles.viewer")}</option>
          </select>
        </label>
        <p className={styles.muted}>{t(locale, `members.roleHelp.${role}`)}</p>
        <button className={`${styles.button} ${styles.buttonPrimary}`} type="submit" disabled={busy}>{t(locale, "members.send")}</button>
      </form>
      {message && <p className={message.kind === "ok" ? styles.notice : styles.problem} role={message.kind === "ok" ? "status" : "alert"}>{message.text}</p>}
      {created && shownLink && <div role="status"><p className={styles.notice}>{t(locale, "members.sent", { email: created.invitation.email })} {t(locale, "members.linkOnce")}</p><code className={styles.code} data-testid="invitation-link">{shownLink}</code></div>}
      <h3>{t(locale, "members.pending")}</h3>
      {invitations.length === 0 ? <p className={styles.muted}>{t(locale, "members.none")}</p> : (
        <ul className={styles.list}>{invitations.map((invitation) => (
          <li className={styles.item} key={invitation.id}>
            <p className={styles.title}>{invitation.email} · {t(locale, `members.roles.${invitation.role}`)}</p>
            <p className={styles.muted}>{t(locale, `members.status.${invitation.status}`, { date: longDate(invitation.expiresAt, locale) })}</p>
            {invitation.status === "open" && <div><button className={styles.button} type="button" disabled={busy} onClick={() => void withdraw(invitation)}>{t(locale, "members.withdraw")}</button></div>}
          </li>))}</ul>)}
      <h3>{t(locale, "archive.title")}</h3>
      <p className={styles.muted}>{t(locale, "archive.description")}</p>
      <div><a className={styles.button} href={`/api/businesses/${businessId}/archive`}>{t(locale, "archive.download")}</a></div>
    </section>
  );
}
