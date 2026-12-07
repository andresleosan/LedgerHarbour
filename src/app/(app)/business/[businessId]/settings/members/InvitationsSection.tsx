"use client";

import { useEffect, useRef, useState } from "react";

import type { SupportedLocale } from "@/i18n/config";
import type { InvitationView } from "@/modules/experience/invitations";
import { t } from "@/modules/experience/text";
import { Button, ButtonLink, Field, Notice, Select, TextInput, focusFirstInvalid, useConfirm, useToast } from "@/ui/primitives";
import { formatDate } from "@/ui/format";

import s from "../_lib/settings.module.css";

type Created = { link: string | null; path: string; invitation: InvitationView };
type Role = "accountant" | "viewer";

// One "@" with text on both sides; the server decides the rest.
const looksLikeEmail = (value: string) => /^[^@\s]+@[^@\s]+$/.test(value.trim());

/** CTL-1: the owner invites an accountant or a viewer, sees who is waiting, and downloads the archive (CTL-4). */
export default function InvitationsSection({ businessId, locale, onChanged }: { businessId: string; locale: SupportedLocale; onChanged(): void }) {
  const api = `/api/businesses/${businessId}/invitations`;
  const toast = useToast();
  const confirm = useConfirm();
  const [invitations, setInvitations] = useState<InvitationView[] | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("accountant");
  const [created, setCreated] = useState<Created | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [copyHelp, setCopyHelp] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [withdrawError, setWithdrawError] = useState<{ id: string; message: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const linkRef = useRef<HTMLElement>(null);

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
    setSendError(null); setCreated(null); setCopyHelp(false);
    if (!looksLikeEmail(email)) {
      setEmailError(t(locale, "members.people.emailInvalid"));
      requestAnimationFrame(() => { if (formRef.current) focusFirstInvalid(formRef.current); });
      return;
    }
    setEmailError(null); setBusy("send");
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, role }) });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
        if (payload.error?.code === "INVALID_REQUEST") {
          setEmailError(t(locale, "members.people.emailInvalid"));
          requestAnimationFrame(() => { if (formRef.current) focusFirstInvalid(formRef.current); });
        } else setSendError(t(locale, "members.people.inviteError"));
        return;
      }
      setCreated(await response.json() as Created);
      setEmail("");
      await load();
    } catch { setSendError(t(locale, "members.people.inviteError")); } finally { setBusy(null); }
  };

  const withdraw = async (invitation: InvitationView) => {
    if (!(await confirm({ title: t(locale, "members.people.withdrawTitle", { email: invitation.email }), body: t(locale, "members.people.withdrawBody"), confirmLabel: t(locale, "members.withdraw"), cancelLabel: t(locale, "members.people.cancel"), tone: "danger" }))) return;
    setBusy(`withdraw:${invitation.id}`); setWithdrawError(null);
    try {
      const response = await fetch(`${api}/${encodeURIComponent(invitation.id)}`, { method: "DELETE" });
      if (!response.ok) { setWithdrawError({ id: invitation.id, message: t(locale, "members.error") }); return; }
      toast.show({ message: t(locale, "members.withdrawn") });
      await load(); onChanged();
    } catch { setWithdrawError({ id: invitation.id, message: t(locale, "members.error") }); } finally { setBusy(null); }
  };

  if (invitations === null) return null;
  // With no configured address the server returns only the path; the owner's own browser completes it.
  const shownLink = created ? (created.link ?? `${window.location.origin}${created.path}`) : null;

  const copyLink = async () => {
    if (!shownLink) return;
    setCopyHelp(false);
    try {
      await navigator.clipboard.writeText(shownLink);
      toast.show({ message: t(locale, "members.people.linkCopied") });
    } catch {
      const node = linkRef.current;
      if (node) { const range = document.createRange(); range.selectNodeContents(node); const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range); }
      setCopyHelp(true);
    }
  };
  const share = () => { if (shownLink) void Promise.resolve(navigator.share({ url: shownLink })).catch(() => undefined); };

  return (
    <>
      <section className="lh-card" aria-labelledby="invite-title">
        <div className={s.section}>
          <h2 id="invite-title">{t(locale, "members.invite")}</h2>
          <p className={s.hint}>{t(locale, "members.intro")}</p>
          <form ref={formRef} className={s.stack} noValidate onSubmit={(event) => void invite(event)}>
            <div className={s.grid2}>
              <Field label={t(locale, "members.email")} error={emailError}>
                {(control) => <TextInput {...control} type="email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={email} onChange={(event) => setEmail(event.target.value)} />}
              </Field>
              <Field label={t(locale, "members.role")}>
                {(control) => (
                  <Select {...control} value={role} onChange={(event) => setRole(event.target.value as Role)}>
                    <option value="accountant">{t(locale, "members.roles.accountant")}</option>
                    <option value="viewer">{t(locale, "members.roles.viewer")}</option>
                  </Select>
                )}
              </Field>
            </div>
            <p className={s.hint}>{t(locale, `members.roleHelp.${role}`)}</p>
            {sendError ? <Notice tone="error">{sendError}</Notice> : null}
            <div className="lh-actions"><Button variant="primary" type="submit" busy={busy === "send"}>{t(locale, "members.send")}</Button></div>
          </form>
          {created && shownLink ? (
            <Notice tone="success">
              <p>{t(locale, "members.sent", { email: created.invitation.email })} {t(locale, "members.linkOnce")}</p>
              <div className="lh-inset">
                <code className={s.linkBox} data-testid="invitation-link" ref={linkRef}>{shownLink}</code>
              </div>
              <div className="lh-row-actions">
                <Button onClick={() => void copyLink()}>{t(locale, "members.people.copyLink")}</Button>
                {typeof navigator !== "undefined" && typeof navigator.share === "function" ? <Button onClick={share}>{t(locale, "members.people.shareLink")}</Button> : null}
              </div>
            </Notice>
          ) : null}
          {copyHelp ? <Notice tone="info">{t(locale, "members.people.copyManually")}</Notice> : null}
          <h3 className={s.sectionTitle}>{t(locale, "members.pending")}</h3>
          {invitations.length === 0 ? <p className={s.hint}>{t(locale, "members.none")}</p> : (
            <ul className={s.rows}>
              {invitations.map((invitation) => (
                <li className={s.row} key={invitation.id}>
                  <div className={s.rowMain}>
                    <p className={s.rowTitle}>{invitation.email}</p>
                    <p className={s.rowMeta}>{t(locale, `members.roles.${invitation.role}`)} · {t(locale, `members.status.${invitation.status}`, { date: formatDate(invitation.expiresAt, locale) })}</p>
                  </div>
                  {invitation.status === "open" ? (
                    <div className={s.errorSlot}>
                      {withdrawError?.id === invitation.id ? <Notice tone="error">{withdrawError.message}</Notice> : null}
                      <div className="lh-row-actions"><Button aria-label={`${t(locale, "members.withdraw")}: ${invitation.email}`} busy={busy === `withdraw:${invitation.id}`} disabled={busy !== null} onClick={() => void withdraw(invitation)}>{t(locale, "members.withdraw")}</Button></div>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <section className="lh-card" aria-labelledby="archive-title">
        <div className={s.section}>
          <h2 id="archive-title">{t(locale, "archive.title")}</h2>
          <p className={s.hint}>{t(locale, "archive.description")}</p>
          <div className="lh-actions"><ButtonLink href={`/api/businesses/${businessId}/archive`} download>{t(locale, "archive.download")}</ButtonLink></div>
        </div>
      </section>
    </>
  );
}
