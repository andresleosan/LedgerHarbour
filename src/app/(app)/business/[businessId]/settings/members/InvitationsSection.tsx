"use client";

import { useEffect, useRef, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { InvitationView } from "@/modules/experience/invitations";
import { t } from "@/modules/experience/text";
import { Button, Field, Notice, Row, Rows, Select, TextInput, focusFirstInvalid, useConfirm, useToast } from "@/ui/primitives";
import { formatDate } from "@/ui/format";

import s from "../_lib/settings.module.css";

type Created = { link: string | null; path: string; invitation: InvitationView };
type Role = "accountant" | "viewer";

// One "@" with text on both sides; the server decides the rest.
const looksLikeEmail = (value: string) => /^[^@\s]+@[^@\s]+$/.test(value.trim());

/** CTL-1: the owner invites an accountant or a viewer, and sees who is waiting. `alone`: nobody else has access yet, so the form is already open. */
export default function InvitationsSection({ businessId, locale, alone, onChanged }: { businessId: string; locale: SupportedLocale; alone: boolean; onChanged(): void }) {
  const api = `/api/businesses/${businessId}/invitations`;
  const toast = useToast();
  const confirm = useConfirm();
  const [invitations, setInvitations] = useState<InvitationView[] | null>(null);
  /** Null until the owner opens or closes the form. */
  const [opened, setOpened] = useState<boolean | null>(null);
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

  /** `quiet`: a look after a failed save must not take the form away. */
  const load = async (quiet = false) => {
    try {
      const response = await fetch(api);
      // Only the owner may invite: for anyone else the section stays out of the way.
      if (!response.ok) { setInvitations(null); return; }
      setInvitations((await response.json() as { invitations: InvitationView[] }).invitations);
    } catch { if (!quiet) setInvitations(null); }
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
    } catch {
      setSendError(messages[locale].ui.common.offline);
      // It may have been created: the list below says so, and it can be withdrawn there.
      await load(true);
    } finally { setBusy(null); }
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

  const waiting = invitations.filter((invitation) => invitation.status === "open");
  const past = invitations.filter((invitation) => invitation.status !== "open");
  const formOpen = opened ?? (alone && waiting.length === 0);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const again = () => { setCreated(null); setCopyHelp(false); openForm(); };
  const openForm = () => { setOpened(true); requestAnimationFrame(() => formRef.current?.querySelector("input")?.focus()); };
  const close = () => { setOpened(false); setEmailError(null); setSendError(null); requestAnimationFrame(() => document.getElementById("invite-open")?.focus()); };

  const row = (invitation: InvitationView) => (
    <Row
      key={invitation.id}
      title={invitation.email}
      detail={`${t(locale, `members.roles.${invitation.role}`)} · ${t(locale, `members.status.${invitation.status}`, { date: formatDate(invitation.expiresAt, locale) })}`}
      action={invitation.status === "open" ? <Button variant="quiet" aria-label={`${t(locale, "members.withdraw")}: ${invitation.email}`} busy={busy === `withdraw:${invitation.id}`} disabled={busy !== null} onClick={() => void withdraw(invitation)}>{t(locale, "members.withdraw")}</Button> : undefined}
      below={withdrawError?.id === invitation.id ? <Notice tone="error">{withdrawError.message}</Notice> : undefined}
    />
  );

  return (
    <div className={s.section}>
      {created && shownLink ? (
        <>
          <Notice tone="success">
            <div className={s.stack}>
              <p className={s.line}>{t(locale, created.link === null ? "members.sentNoLink" : "members.sent", { email: created.invitation.email })}</p>
              <div className="lh-inset">
                <code className={s.linkBox} data-testid="invitation-link" ref={linkRef}>{shownLink}</code>
              </div>
              <p className={s.line}>{t(locale, "members.linkOnce")}</p>
              <div className="lh-row-actions">
                {canShare ? <Button variant="primary" onClick={share}>{t(locale, "members.people.shareLink")}</Button> : null}
                <Button variant={canShare ? "secondary" : "primary"} onClick={() => void copyLink()}>{t(locale, "members.people.copyLink")}</Button>
                <Button variant="quiet" onClick={again}>{t(locale, "members.inviteAnother")}</Button>
              </div>
            </div>
          </Notice>
          {copyHelp ? <Notice tone="info">{t(locale, "members.people.copyManually")}</Notice> : null}
        </>
      ) : formOpen ? (
        <section className="lh-card" aria-labelledby="invite-title">
          <div className={s.section}>
            <h2 id="invite-title">{t(locale, "members.invite")}</h2>
            <p className={s.hint}>{t(locale, "members.intro")}</p>
            <form ref={formRef} className={`${s.stack} lh-measure`} noValidate onSubmit={(event) => void invite(event)}>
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
              <p className={s.hint}>{t(locale, `members.roleHelp.${role}`)}</p>
              {sendError ? <Notice tone="error">{sendError}</Notice> : null}
              <div className="lh-actions">
                <Button variant="primary" type="submit" busy={busy === "send"}>{t(locale, "members.send")}</Button>
                {opened ? <Button disabled={busy === "send"} onClick={close}>{t(locale, "members.people.cancel")}</Button> : null}
              </div>
            </form>
          </div>
        </section>
      ) : <div><Button id="invite-open" onClick={openForm}>{t(locale, "members.invite")}</Button></div>}
      {waiting.length > 0 ? (
        <section className="lh-card" aria-labelledby="invite-waiting">
          <h2 className={s.sectionTitle} id="invite-waiting">{t(locale, "members.pending")}</h2>
          <Rows labelledBy="invite-waiting">{waiting.map(row)}</Rows>
        </section>
      ) : null}
      {past.length > 0 ? (
        <details className="lh-disclosure">
          <summary>{t(locale, "members.past", { count: past.length })}</summary>
          <Rows label={t(locale, "members.past", { count: past.length })}>{past.map(row)}</Rows>
        </details>
      ) : null}
    </div>
  );
}
