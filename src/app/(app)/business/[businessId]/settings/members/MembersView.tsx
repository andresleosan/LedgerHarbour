"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import type { SupportedLocale } from "@/i18n/config";
import { t } from "@/modules/experience/text";
import { humanLabel } from "@/ui/labels/human-label";
import { Badge, Button, ConfirmDialog, ErrorState, LoadingState, Notice, PageHeader, useConfirm, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { PageAccess } from "../_lib/page-access";
import { RowMore } from "../_lib/RowMore";
import s from "../_lib/settings.module.css";
import InvitationsSection from "./InvitationsSection";

type Role = "owner_admin" | "general_admin" | "administrator" | "accountant" | "viewer";
type Member = {
  membershipId: string; userId: string; businessId: string; role: Role; isActive: boolean; capabilities: string[];
  /** Only for the caller's own row and for people the caller may act on; the server withholds the rest. */
  email?: string | null; isSelf?: boolean;
};
type ErrorPayload = { error?: { code?: string } };
type RowAction = "makeManager" | "remove" | "transfer";

/** Which buttons a member row shows, and which sit behind "More" (plan 10.2). Pure, so a test can pin it. */
export function rowActions(member: Pick<Member, "role" | "capabilities" | "isSelf">): { visible: RowAction[]; more: RowAction[] } {
  if (member.isSelf) return { visible: [], more: [] };
  const caps = member.capabilities;
  const callerIsOwner = caps.includes("invite_members");
  if (member.role === "accountant" || member.role === "viewer") return { visible: callerIsOwner ? ["remove"] : [], more: [] };
  if (member.role === "administrator") {
    if (caps.includes("set_general_admin")) {
      return { visible: ["makeManager", "remove"], more: caps.includes("transfer_ownership") ? ["transfer"] : [] };
    }
    return { visible: caps.includes("remove_administrator") ? ["remove"] : [], more: [] };
  }
  if (member.role === "general_admin") {
    const visible: RowAction[] = [];
    if (caps.includes("remove_general_admin")) visible.push("remove");
    if (caps.includes("transfer_ownership")) visible.push("transfer");
    return { visible, more: [] };
  }
  return { visible: [], more: [] };
}

export default function MembersView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale, hrefFor } = useUrlLocale();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const api = `/api/businesses/${businessId}`;
  const mayList = access === null || access.canManagePeople;

  const [members, setMembers] = useState<Member[] | null>(null);
  const [loadError, setLoadError] = useState<"load" | "denied" | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [transferTarget, setTransferTarget] = useState<Member | null>(null);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);

  const businessName = access?.businessName ?? t(locale, "members.people.thisBusiness");

  const load = useCallback(async () => {
    try {
      const [listResponse, requestsResponse] = await Promise.all([
        fetch(`${api}/members/list`),
        fetch(`${api}/join-requests`).catch(() => null),
      ]);
      if (!listResponse.ok) {
        const payload = await listResponse.json().catch(() => ({})) as ErrorPayload;
        setLoadError(payload.error?.code === "INSUFFICIENT_CAPABILITY" ? "denied" : "load");
        return;
      }
      setMembers(await listResponse.json() as Member[]);
      setLoadError(null);
      if (requestsResponse?.ok) {
        const requests = await requestsResponse.json().catch(() => null) as unknown;
        setWaiting(Array.isArray(requests) ? requests.length : 0);
      }
    } catch {
      setLoadError("load");
    }
  }, [api]);

  useEffect(() => { if (mayList) void load(); }, [mayList, load]);

  if (!mayList) {
    return (
      <div className={s.page}>
        <PageHeader title={t(locale, "members.people.title")} description={access ? t(locale, "members.people.description", { business: access.businessName }) : t(locale, "members.people.descriptionNoName")} />
        <Notice tone="info">{t(locale, "members.people.notAllowed", { role: humanLabel("role", access!.role, locale) })}</Notice>
      </div>
    );
  }

  const personOf = (member: Member) => member.email ?? t(locale, "members.people.thisRole", { role: humanLabel("role", member.role, locale) });
  const failure = (response: Response, payload: ErrorPayload) =>
    response.status === 403 || payload.error?.code === "INSUFFICIENT_CAPABILITY" ? t(locale, "members.people.noPermission") : t(locale, "members.people.actionError");

  const change = async (member: Member, key: string, request: () => Promise<Response>, done: string) => {
    setBusy(key);
    setRowErrors((current) => { const next = { ...current }; delete next[member.membershipId]; return next; });
    try {
      const response = await request();
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as ErrorPayload;
        setRowErrors((current) => ({ ...current, [member.membershipId]: failure(response, payload) }));
        return;
      }
      toast.show({ message: done });
      await load();
    } catch {
      setRowErrors((current) => ({ ...current, [member.membershipId]: t(locale, "members.people.actionError") }));
    } finally { setBusy(null); }
  };

  const patch = (member: Member, action: "set_general_admin" | "remove_general_admin" | "remove_administrator") =>
    fetch(`${api}/members/${encodeURIComponent(member.membershipId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });

  const makeManager = async (member: Member) => {
    const person = personOf(member);
    if (!(await confirm({ title: t(locale, "members.people.makeManagerTitle", { person }), body: t(locale, "members.people.makeManagerBody"), confirmLabel: t(locale, "members.people.makeManager"), cancelLabel: t(locale, "members.people.cancel"), tone: "default" }))) return;
    await change(member, `${member.membershipId}:makeManager`, () => patch(member, "set_general_admin"), t(locale, "members.people.madeManager", { person }));
  };

  const removeAccess = async (member: Member) => {
    const person = personOf(member);
    if (!(await confirm({ title: t(locale, "members.people.removeTitle", { person }), body: t(locale, "members.people.removeBody", { business: businessName }), confirmLabel: t(locale, "members.people.removeAccess"), cancelLabel: t(locale, "members.people.cancel"), tone: "danger" }))) return;
    const request = member.role === "accountant" || member.role === "viewer"
      ? () => fetch(`${api}/invited-members/${encodeURIComponent(member.membershipId)}`, { method: "DELETE" })
      : () => patch(member, member.capabilities.includes("remove_general_admin") ? "remove_general_admin" : "remove_administrator");
    await change(member, `${member.membershipId}:remove`, request, t(locale, "members.people.removed", { person }));
  };

  const openTransfer = (member: Member) => { setTransferError(null); setTransferTarget(member); };

  const transfer = async () => {
    if (!transferTarget || !access) return;
    setTransferBusy(true); setTransferError(null);
    try {
      const response = await fetch(`${api}/ownership/transfer`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetMembershipId: transferTarget.membershipId, confirmationName: access.businessName, reauthenticatedAt: new Date().toISOString() }),
      });
      if (!response.ok) { setTransferError(t(locale, "members.transfer.failed")); return; }
      const person = personOf(transferTarget);
      setTransferTarget(null);
      toast.show({ message: t(locale, "members.transfer.done", { person }) });
      // The caller is now a bookkeeper: the server snapshot of their role must be re-read, and the list would answer 403.
      router.refresh();
    } catch { setTransferError(t(locale, "members.transfer.failed")); } finally { setTransferBusy(false); }
  };

  const labels: Record<RowAction, string> = {
    makeManager: t(locale, "members.people.makeManager"),
    remove: t(locale, "members.people.removeAccess"),
    transfer: t(locale, "members.people.transfer"),
  };
  const run = (member: Member, action: RowAction) => {
    if (action === "makeManager") void makeManager(member);
    else if (action === "remove") void removeAccess(member);
    else openTransfer(member);
  };

  // On top only while somebody waits.
  const requestsLink = (
    <Link className={s.linkRow} href={hrefFor(`/business/${businessId}/members`)}>
      <span>{t(locale, "members.people.requests")}</span>
      {waiting > 0 ? <Badge tone="warning">{t(locale, "members.people.requestsWaiting", { count: waiting })}</Badge> : null}
    </Link>
  );
  const transferPerson = transferTarget ? personOf(transferTarget) : "";
  const retry = { label: t(locale, "members.people.retry"), onClick: () => { setLoadError(null); void load(); } };

  return (
    <div className={s.page}>
      <PageHeader title={t(locale, "members.people.title")} description={access ? t(locale, "members.people.description", { business: access.businessName }) : t(locale, "members.people.descriptionNoName")} />
      <section className="lh-card" aria-labelledby="people-title">
        <div className={s.section}>
          <h2 id="people-title">{t(locale, "members.people.listTitle")}</h2>
          {loadError === "denied" ? <Notice tone="info">{t(locale, "members.people.noPermission")}</Notice> : null}
          {loadError === "load" ? <ErrorState title={t(locale, "members.people.loadError")} body={t(locale, "members.people.actionError")} retry={retry} /> : null}
          {loadError === null && members === null ? <LoadingState label={t(locale, "members.people.listTitle")} /> : null}
          {loadError === null && members !== null ? (
            <>
              {waiting > 0 ? requestsLink : null}
              <ul className={s.rows} aria-labelledby="people-title">
                  {members.map((member) => {
                    const { visible, more } = rowActions(member);
                    const person = personOf(member);
                    const role = humanLabel("role", member.role, locale);
                    const rowBusy = busy?.startsWith(`${member.membershipId}:`) ?? false;
                    const label = (action: RowAction) => t(locale, "members.people.actionFor", { action: labels[action], person });
                    return (
                      <li className={s.row} key={member.membershipId}>
                        <div className={s.rowMain}>
                          <p className={s.rowTitle}>{member.email ?? role}</p>
                          {member.email ? <p className={s.rowMeta}>{role}</p> : null}
                          {member.isSelf ? <Badge tone="neutral">{t(locale, "members.people.you")}</Badge> : null}
                        </div>
                        {visible.length > 0 || more.length > 0 ? (
                          <div className={s.errorSlot}>
                            {rowErrors[member.membershipId] ? <Notice tone="error">{rowErrors[member.membershipId]}</Notice> : null}
                            <div className="lh-row-actions">
                              {visible.map((action) => (
                                <Button key={action} variant={action === "makeManager" ? "primary" : "secondary"} aria-label={label(action)} busy={busy === `${member.membershipId}:${action}`} disabled={rowBusy} onClick={() => run(member, action)}>{labels[action]}</Button>
                              ))}
                              {more.length > 0 ? (
                                <RowMore label={t(locale, "members.people.actionFor", { action: t(locale, "members.people.more"), person })} title={person} more={t(locale, "members.people.more")} actions={more.map((action) => ({ label: labels[action], onSelect: () => run(member, action) }))} />
                              ) : null}
                            </div>
                          </div>
                        ) : rowErrors[member.membershipId] ? <Notice tone="error">{rowErrors[member.membershipId]}</Notice> : null}
                      </li>
                    );
                  })}
              </ul>
              {waiting > 0 ? null : requestsLink}
              <RoleGuide locale={locale} />
            </>
          ) : null}
        </div>
      </section>
      {(access ? access.isOwner : members?.some((member) => member.capabilities.includes("invite_members"))) ? (
        <InvitationsSection businessId={businessId} locale={locale} onChanged={() => void load()} />
      ) : null}
      <ConfirmDialog
        open={transferTarget !== null && access !== null}
        tone="danger"
        title={t(locale, "members.transfer.title", { business: businessName, person: transferPerson })}
        body={(
          <>
            <p>{t(locale, "members.transfer.body", { person: transferPerson })}</p>
            <p>{t(locale, "members.transfer.typeName")} <strong>{access?.businessName}</strong></p>
          </>
        )}
        confirmPhrase={access?.businessName ?? ""}
        confirmLabel={t(locale, "members.transfer.confirm")}
        cancelLabel={t(locale, "members.people.cancel")}
        busy={transferBusy}
        error={transferError}
        onConfirm={() => void transfer()}
        onCancel={() => { if (!transferBusy) setTransferTarget(null); }}
      />
    </div>
  );
}

const GUIDE_ROLES: Role[] = ["owner_admin", "general_admin", "administrator", "accountant", "viewer"];

function RoleGuide({ locale }: { locale: SupportedLocale }) {
  return (
    <details className="lh-disclosure">
      <summary>{t(locale, "members.guide.title")}</summary>
      <div className={s.disclosureBody}>
        {GUIDE_ROLES.map((role) => (
          <div key={role}>
            <p className={s.rowTitle}>{humanLabel("role", role, locale)}</p>
            <p className={s.line}>{t(locale, `members.guide.${role}`)}</p>
            <p className={s.hint}>{t(locale, `members.guide.how.${role}`)}</p>
          </div>
        ))}
      </div>
    </details>
  );
}
