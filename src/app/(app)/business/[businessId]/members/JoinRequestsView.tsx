"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { t } from "@/modules/experience/text";
import { humanLabel } from "@/ui/labels/human-label";
import { Button, ButtonLink, EmptyState, ErrorState, LoadingState, Notice, PageHeader, Row, Rows, useConfirm, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { PageAccess } from "../settings/_lib/page-access";
import s from "../settings/_lib/settings.module.css";

type JoinRequest = { id: string; requesterId: string; status: string; requesterEmail?: string | null };
type ErrorKey = "network" | "access" | "conflict" | "invalidTransition" | "hidden" | "generic";

function errorKey(code: string | undefined): ErrorKey {
  if (code === "NETWORK_ERROR") return "network";
  if (code === "INSUFFICIENT_CAPABILITY") return "access";
  if (code === "REPOSITORY_CONFLICT") return "conflict";
  if (code === "INVALID_JOIN_REQUEST_TRANSITION") return "invalidTransition";
  if (code === "JOIN_REQUEST_NOT_FOUND") return "hidden";
  return "generic";
}

export default function JoinRequestsView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale, hrefFor } = useUrlLocale();
  const toast = useToast();
  const confirm = useConfirm();
  const api = `/api/businesses/${businessId}/join-requests`;
  const mayList = access === null || access.canManagePeople;
  const [requests, setRequests] = useState<JoinRequest[] | null>(null);
  const [loadError, setLoadError] = useState<ErrorKey | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; key: ErrorKey } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(api);
      const payload = await response.json() as JoinRequest[] & { error?: { code?: string } };
      if (!response.ok) { setLoadError(errorKey(payload.error?.code)); return; }
      setRequests(payload); setLoadError(null);
    } catch { setLoadError("network"); }
  }, [api]);

  useEffect(() => { if (mayList) void load(); }, [mayList, load]);

  const title = t(locale, "members.requests.title");
  const description = t(locale, "members.requests.descriptionNoName");

  if (!mayList) {
    return (
      <div className="lh-page">
        <PageHeader title={title} description={description} />
        <Notice tone="info">{t(locale, "members.requests.notAllowed")}</Notice>
      </div>
    );
  }

  const personOf = (request: JoinRequest) => request.requesterEmail ?? t(locale, "members.requests.unknownPerson");
  const wantedRole = humanLabel("role", "administrator", locale);

  const review = async (request: JoinRequest, decision: "approved" | "rejected") => {
    const person = personOf(request);
    // Rejecting can be asked for again. Letting someone in cannot be undone: taking it away does not take back what they saw.
    if (decision === "approved" && !(await confirm({ title: t(locale, "members.requests.approveTitle", { person }), body: t(locale, "members.requests.approveBody"), confirmLabel: t(locale, "members.requests.approveConfirm"), cancelLabel: t(locale, "members.requests.cancel"), tone: "default" }))) return;
    setBusy(request.id); setRowError(null);
    try {
      const response = await fetch(api, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ joinRequestId: request.id, decision }) });
      const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
      if (!response.ok) { setRowError({ id: request.id, key: errorKey(payload.error?.code) }); return; }
      setRequests((current) => (current ?? []).filter((item) => item.id !== request.id));
      toast.show({ message: t(locale, decision === "approved" ? "members.requests.approved" : "members.requests.rejected", { person }) });
      requestAnimationFrame(() => {
        const target = headingRef.current ?? document.querySelector("h1");
        target?.setAttribute("tabindex", "-1");
        target?.focus();
      });
    } catch { setRowError({ id: request.id, key: "network" }); } finally { setBusy(null); }
  };

  return (
    <div className="lh-page">
      <PageHeader title={title} description={description} />
      {loadError ? (
        <ErrorState title={t(locale, "members.requests.listTitle")} body={t(locale, `members.requests.errors.${loadError}`)} retry={{ label: t(locale, "members.requests.retry"), onClick: () => { setLoadError(null); void load(); } }} />
      ) : requests === null ? <LoadingState label={t(locale, "members.requests.listTitle")} /> : requests.length === 0 ? (
        <EmptyState title={t(locale, "members.requests.emptyTitle")} body={t(locale, "members.requests.empty")} action={<ButtonLink href={hrefFor(`/business/${businessId}/settings/members`)}>{t(locale, "members.requests.emptyLink")}</ButtonLink>} />
      ) : (
        <section className="lh-card" aria-labelledby="requests-title">
          <h2 className={s.sectionTitle} id="requests-title" tabIndex={-1} ref={headingRef}>{t(locale, "members.requests.listTitle")}</h2>
          <Rows labelledBy="requests-title">
            {requests.map((request) => {
              const person = personOf(request);
              const known = Boolean(request.requesterEmail);
              return (
                <Row
                  key={request.id}
                  title={person}
                  detail={t(locale, "members.requests.wants", { role: wantedRole })}
                  below={(
                    <>
                      {known ? null : <p className={s.hint}>{t(locale, "members.requests.unknownHint")}</p>}
                      {rowError?.id === request.id ? <Notice tone="error">{t(locale, `members.requests.errors.${rowError.key}`)}</Notice> : null}
                      <div className="lh-row-actions">
                        <Button variant={known ? "primary" : "secondary"} aria-label={t(locale, "members.requests.approveFor", { person })} busy={busy === request.id} disabled={busy !== null} onClick={() => void review(request, "approved")}>{t(locale, "members.requests.approve")}</Button>
                        <Button aria-label={t(locale, "members.requests.rejectFor", { person })} disabled={busy !== null} onClick={() => void review(request, "rejected")}>{t(locale, "members.requests.reject")}</Button>
                      </div>
                    </>
                  )}
                />
              );
            })}
          </Rows>
        </section>
      )}
    </div>
  );
}
