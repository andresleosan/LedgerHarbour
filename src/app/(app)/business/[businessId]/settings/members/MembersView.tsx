"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import type { SupportedLocale } from "@/i18n/config";
import { t } from "@/modules/experience/text";
import { humanLabel } from "@/ui/labels/human-label";
import { Badge, ConfirmDialog, ErrorState, LoadingState, Notice, PageHeader, Row, RowMore, Rows, useConfirm, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { PageAccess } from "../_lib/page-access";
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

/** What a member row offers behind «⋯», in order. Pure, so a test can pin it. */
export function rowActions(member: Pick<Member, "role" | "capabilities" | "isSelf">): RowAction[] {
  if (member.isSelf) return [];
  const caps = member.capabilities;
  const actions: RowAction[] = [];
  if (member.role === "accountant" || member.role === "viewer") return caps.includes("invite_members") ? ["remove"] : [];
  if (member.role === "administrator") {
    if (caps.includes("set_general_admin") || caps.includes("remove_administrator")) actions.push("remove");
    if (caps.includes("set_general_admin")) actions.push("makeManager");
    if (caps.includes("set_general_admin") && caps.includes("transfer_ownership")) actions.push("transfer");
  }
  if (member.role === "general_admin") {
    if (caps.includes("remove_general_admin")) actions.push("remove");
    if (caps.includes("transfer_ownership")) actions.push("transfer");
  }
  return actions;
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
      <div className="lh-page">
        <PageHeader title={t(locale, "members.people.title")} />
        <Notice tone="info">{t(locale, "members.people.notAllowed", { role: humanLabel("role", access!.role, locale) })}</Notice>
      </div>
    );
  }

  const personOf = (member: Member) => member.email ?? t(locale, "members.people.thisRole", { role: humanLabel("role", member.role, locale) });
  const failure = (response: Response, payload: ErrorPayload) =>
    response.status === 403 || payload.error?.code === "INSUFFICIENT_CAPABILITY" ? t(locale, "members.people.noPermission") : t(locale, "members.people.actionError");

  const change = async (member: Member, request: () => Promise<Response>, done: string) => {
    setBusy(member.membershipId);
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
    await change(member, () => patch(member, "set_general_admin"), t(locale, "members.people.madeManager", { person }));
  };

  const removeAccess = async (member: Member) => {
    const person = personOf(member);
    if (!(await confirm({ title: t(locale, "members.people.removeTitle", { person }), body: t(locale, "members.people.removeBody", { business: businessName }), confirmLabel: t(locale, "members.people.removeAccess"), cancelLabel: t(locale, "members.people.cancel"), tone: "danger" }))) return;
    const request = member.role === "accountant" || member.role === "viewer"
      ? () => fetch(`${api}/invited-members/${encodeURIComponent(member.membershipId)}`, { method: "DELETE" })
      : () => patch(member, member.capabilities.includes("remove_general_admin") ? "remove_general_admin" : "remove_administrator");
    await change(member, request, t(locale, "members.people.removed", { person }));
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

  const requestsHref = hrefFor(`/business/${businessId}/members`);
  const isOwner = access ? access.isOwner : members?.some((member) => member.capabilities.includes("invite_members")) ?? false;
  const transferPerson = transferTarget ? personOf(transferTarget) : "";
  const retry = { label: t(locale, "members.people.retry"), onClick: () => { setLoadError(null); void load(); } };

  const people = (
    <section className="lh-card" aria-labelledby="people-title">
      <h2 className="sr-only" id="people-title">{t(locale, "members.people.listTitle")}</h2>
      {loadError === "denied" ? <Notice tone="info">{t(locale, "members.people.noPermission")}</Notice> : null}
      {loadError === "load" ? <ErrorState title={t(locale, "members.people.loadError")} body={t(locale, "members.people.actionError")} retry={retry} /> : null}
      {loadError === null && members === null ? <LoadingState label={t(locale, "members.people.listTitle")} /> : null}
      {loadError === null && members !== null ? (
        <>
          <Rows labelledBy="people-title">
            {members.map((member) => {
              const actions = rowActions(member);
              const role = humanLabel("role", member.role, locale);
              const error = rowErrors[member.membershipId];
              return (
                <Row
                  key={member.membershipId}
                  title={member.email ?? role}
                  detail={[member.email ? role : null, member.isSelf ? t(locale, "members.people.you") : null].filter(Boolean).join(" · ") || undefined}
                  action={actions.length > 0 ? (
                    <RowMore name={personOf(member)} disabled={busy === member.membershipId} actions={actions.map((action) => ({ label: labels[action], onSelect: () => run(member, action) }))} />
                  ) : undefined}
                  below={error ? <Notice tone="error">{error}</Notice> : undefined}
                />
              );
            })}
            {waiting > 0 ? null : <Row title={t(locale, "members.people.requests")} href={requestsHref} />}
          </Rows>
          <RoleGuide locale={locale} />
        </>
      ) : null}
    </section>
  );

  return (
    <div className="lh-page">
      <PageHeader title={t(locale, "members.people.title")} />
      {/* On top only while somebody waits. */}
      {waiting > 0 ? (
        <Rows label={t(locale, "members.people.requests")}>
          <Row title={t(locale, "members.people.requests")} badge={<Badge tone="warning">{t(locale, "members.people.requestsWaiting", { count: waiting })}</Badge>} href={requestsHref} />
        </Rows>
      ) : null}
      {isOwner ? (
        <div className="lh-columns">
          {people}
          <aside><InvitationsSection businessId={businessId} locale={locale} alone={members?.length === 1} onChanged={() => void load()} /></aside>
        </div>
      ) : people}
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
