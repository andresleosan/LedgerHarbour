"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { PlatformAdministratorDto, PlatformBusinessDto } from "@/modules/platform/platform-service";
import type { PlatformSummaryDto } from "@/modules/platform/platform-summary";
import type { ProjectDto } from "@/modules/projects/types";
import { humanLabel, labelFrom } from "@/ui/labels/human-label";
import { AdminActionDialog, type AdminActionValues } from "@/ui/platform/AdminActionDialog";
import {
  ADMINISTRATOR_STATUSES,
  BUSINESS_STATUSES,
  PLATFORM_ADMINISTRATOR_STATUSES,
  PROJECT_STATUSES,
  type AdminSection,
} from "@/ui/platform/admin-sections";
import { formatPlatformDate } from "@/ui/platform/platform-date";
import StatusBadge from "@/ui/platform/StatusBadge";
import { Badge } from "@/ui/primitives/Badge";
import { Button } from "@/ui/primitives/Button";
import { Chips } from "@/ui/primitives/Chips";
import { DataTable, type Column } from "@/ui/primitives/DataTable";
import { Field } from "@/ui/primitives/Field";
import { Notice } from "@/ui/primitives/Notice";
import { PageHeader } from "@/ui/primitives/PageHeader";
import { Row, Rows } from "@/ui/primitives/Row";
import { EmptyState } from "@/ui/primitives/States";
import { TextInput } from "@/ui/primitives/TextInput";
import { useToast } from "@/ui/primitives/Toast";

import styles from "./admin.module.css";

type Action = "approve" | "reject" | "suspend" | "reactivate" | "revoke" | "remove";
type Kind = "business" | "project" | "administrator" | "platformAdministrator";

interface DialogState {
  kind: Kind;
  id: string;
  name: string;
  action: Action;
}

interface PlatformAdminPanelProps {
  summary: PlatformSummaryDto;
  locale: SupportedLocale;
  section?: AdminSection;
  /** The table filter the page opens with (`?status=`), already checked against the section's statuses. */
  initialStatus?: string;
  /** The address of whoever is looking, to mark their own row. */
  currentEmail?: string;
}

const DANGER_ACTIONS: ReadonlySet<Action> = new Set(["reject", "suspend", "revoke", "remove"]);

const SOON_MS = 30 * 24 * 60 * 60 * 1000;

/** How near the end of a service is. */
function serviceEnd(value: string): "passed" | "soon" | "later" {
  const left = new Date(value).getTime() - Date.now();
  return left < 0 ? "passed" : left <= SOON_MS ? "soon" : "later";
}

function mailto(email: string, subject: string, body?: string): string {
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ""}`;
}

/** Pending first, then by name. */
function byPendingThenName<Row>(rows: Row[], isPending: (row: Row) => boolean, nameOf: (row: Row) => string, locale: SupportedLocale): Row[] {
  return [...rows].sort((a, b) => Number(isPending(b)) - Number(isPending(a)) || nameOf(a).localeCompare(nameOf(b), locale));
}

function actionsForBusiness(business: PlatformBusinessDto): Action[] {
  if (business.status === "pending") return ["approve", "reject"];
  if (business.status === "active") return ["suspend"];
  if (business.status === "suspended") return ["reactivate"];
  return [];
}

function actionsForProject(project: ProjectDto): Action[] {
  if (project.status === "pending") return ["approve", "reject"];
  if (project.status === "active") return ["suspend"];
  if (project.status === "suspended") return ["reactivate"];
  return [];
}

function actionsForAdministrator(administrator: PlatformAdministratorDto): Action[] {
  if (administrator.status === "pending") return ["approve"];
  if (administrator.status === "active") return ["suspend", "revoke"];
  return [];
}

export default function PlatformAdminPanel({ summary, locale, section = "all", initialStatus = "all", currentEmail }: PlatformAdminPanelProps) {
  const router = useRouter();
  const toast = useToast();
  const copy = messages[locale].platform;
  const startWith = (allowed: readonly string[]) => (allowed.includes(initialStatus) ? initialStatus : "all");

  const [filters, setFilters] = useState({
    businesses: startWith(BUSINESS_STATUSES),
    projects: startWith(PROJECT_STATUSES),
    platformAdministrators: startWith(PLATFORM_ADMINISTRATOR_STATUSES),
    administrators: startWith(ADMINISTRATOR_STATUSES),
  });
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const lastDialog = useRef<DialogState | null>(null);
  if (dialog) lastDialog.current = dialog;
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [platformAdminEmail, setPlatformAdminEmail] = useState("");
  const [platformAdminReason, setPlatformAdminReason] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLInputElement>(null);

  const statusMap: Record<string, string> = {
    pending: copy.pending,
    active: copy.active,
    suspended: copy.suspended,
    rejected: copy.rejected,
    revoked: copy.revoked,
    inactive: copy.inactive,
  };
  const statusLabel = (value: string) => labelFrom(statusMap, value, copy.statusUnknown);
  const actionLabel = (action: Action) => copy[action];
  const businessName = (id: string) => summary.businesses.find((business) => business.id === id)?.name ?? copy.unknownBusiness;
  const requesterEmail = (id: string) => summary.requesters[id] ?? copy.unknownPerson;
  const personName = (administrator: PlatformAdministratorDto) => administrator.email ?? copy.unknownPerson;

  const isMe = (email: string) => currentEmail !== undefined && email.toLowerCase() === currentEmail.trim().toLowerCase();

  const openAction = (kind: Kind, id: string, name: string, action: Action) => {
    setDialogError(null);
    setDialog({ kind, id, name, action });
  };

  /** Nobody tells the owner, so the notice says it and offers to write. The reason is internal and never goes in the mail. */
  const noticeFor = ({ kind, id, name, action }: DialogState): Parameters<typeof toast.show>[0] => {
    if (kind !== "business" || (action !== "approve" && action !== "reject")) return { message: copy.saved };
    const approved = action === "approve";
    const business = summary.businesses.find((candidate) => candidate.id === id);
    const email = business ? summary.requesters[business.requesterId] : undefined;
    const named = (text: string) => text.replace("{name}", () => name);
    const href = email ? mailto(email, named(approved ? copy.mailReadySubject : copy.mailSubject), approved ? named(copy.mailReadyBody) : undefined) : null;
    return {
      message: named(approved ? copy.approvedNotice : copy.rejectedNotice),
      action: href ? { label: copy.writeOwner, run: () => { window.location.href = href; } } : undefined,
    };
  };

  const submitAction = async (values: AdminActionValues) => {
    if (!dialog) return;
    setBusy(true);
    setDialogError(null);
    try {
      const basePath = dialog.kind === "business"
        ? `/api/platform/businesses/${dialog.id}`
        : dialog.kind === "project"
          ? `/api/platform/projects/${dialog.id}`
          : `/api/platform/administrators/${dialog.id}`;
      const endpointAction = dialog.kind === "platformAdministrator"
        ? ""
        : dialog.kind === "administrator" && (dialog.action === "revoke" || dialog.action === "suspend")
        ? "suspend"
        : dialog.action;
      const body = dialog.kind === "platformAdministrator"
        ? { reason: values.reason }
        : dialog.kind === "administrator"
        ? dialog.action === "approve" ? { reason: values.reason } : { action: dialog.action, reason: values.reason }
        : dialog.action === "approve" && dialog.kind === "business"
          ? { serviceExpiresAt: values.serviceExpiresAt ? new Date(`${values.serviceExpiresAt}T23:59:59.000Z`).toISOString() : undefined, reason: values.reason }
          : { reason: values.reason };
      const response = await fetch(`${basePath}${endpointAction ? `/${endpointAction}` : ""}`, {
        method: dialog.kind === "platformAdministrator" ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      if (!response.ok) throw new Error(payload?.error?.message ?? copy.actionError);
      setDialog(null);
      toast.show(noticeFor(dialog));
      router.refresh();
    } catch (actionError) {
      setDialogError(actionError instanceof Error ? actionError.message : copy.actionError);
    } finally {
      setBusy(false);
    }
  };

  const addPlatformAdministrator = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = platformAdminEmail.trim();
    const reason = platformAdminReason.trim();
    setFormError(null);
    setEmailError(email === "" ? copy.emailRequired : null);
    setReasonError(reason === "" ? copy.reasonRequired : null);
    if (email === "") { emailRef.current?.focus(); return; }
    if (reason === "") { reasonRef.current?.focus(); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/platform/administrators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, reason }),
      });
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      if (!response.ok) throw new Error(payload?.error?.message ?? copy.actionError);
      setPlatformAdminEmail("");
      setPlatformAdminReason("");
      toast.show({ message: copy.saved });
      router.refresh();
    } catch (actionError) {
      setFormError(actionError instanceof Error ? actionError.message : copy.actionError);
    } finally {
      setBusy(false);
    }
  };

  const rowActions = (kind: Kind, id: string, name: string, actions: Action[]): ReactNode => actions.length === 0 ? null : (
    <div className="lh-row-actions">
      {actions.map((action) => (
        <Button
          key={action}
          variant={action === "approve" ? "primary" : "secondary"}
          onClick={() => openAction(kind, id, name, action)}
          disabled={busy}
          aria-label={`${actionLabel(action)} ${name}`}
        >
          {actionLabel(action)}
        </Button>
      ))}
    </div>
  );

  const statusCell = (status: string) => <StatusBadge status={status} label={statusLabel(status)} />;
  const dateLine = (label: string, value: string | null) => value === null ? null : <span key={label} className={styles.note}>{label} {formatPlatformDate(value, locale)}</span>;
  const dateCell = (lines: ReactNode[]) => {
    const shown = lines.filter(Boolean);
    return shown.length === 0 ? <span className={styles.note}>{formatPlatformDate(null, locale)}</span> : <span className={styles.cell}>{shown}</span>;
  };

  const emptyFor = (title: string, body: string, filter: string, reset: () => void) => (
    filter === "all"
      ? <EmptyState title={title} body={body} />
      : <EmptyState title={copy.emptyFiltered} body={body} action={<Button onClick={reset}>{copy.showAll}</Button>} />
  );

  /** `present`: the status of every row, whatever the filter, to say how many there are of each. */
  const chips = (statuses: readonly string[], present: readonly string[], value: string, onChange: (next: string) => void) => (
    <Chips
      label={copy.filterLabel}
      options={[{ value: "all", label: `${copy.all} ${present.length}` }, ...statuses.map((status) => ({ value: status, label: `${statusLabel(status)} ${present.filter((other) => other === status).length}` }))]}
      value={value}
      onChange={onChange}
    />
  );

  // ---------------------------------------------------------------- tables

  // In the queue everything is waiting: only who and what, with no labels on the phone.
  const queue = section === "all";
  const requesterCell = (business: PlatformBusinessDto) => {
    const email = summary.requesters[business.requesterId];
    if (queue || !email) return requesterEmail(business.requesterId);
    return <a className={styles.mail} href={mailto(email, copy.mailSubject.replace("{name}", () => business.name))}>{email}</a>;
  };
  const serviceLine = (business: PlatformBusinessDto) => {
    if (business.serviceExpiresAt === null || business.status !== "active") return dateLine(copy.serviceExpires, business.serviceExpiresAt);
    const end = serviceEnd(business.serviceExpiresAt);
    if (end === "later") return dateLine(copy.serviceExpires, business.serviceExpiresAt);
    return (
      <span key="service" className={end === "passed" ? `lh-late ${styles.passed}` : styles.soon}>
        {end === "passed" ? copy.servicePassed : copy.serviceExpires} {formatPlatformDate(business.serviceExpiresAt, locale)}
      </span>
    );
  };

  const businessColumns: Column<PlatformBusinessDto>[] = [
    { key: "name", header: copy.business, primary: true, cell: (business) => <span className={styles.name}>{business.name}</span> },
    { key: "requester", header: copy.requestedBy, hideLabelInCard: queue, cell: requesterCell },
  ];
  if (!queue) businessColumns.push(
    {
      key: "status",
      header: copy.status,
      cell: (business) => (
        <span className={styles.cell}>
          <span>{statusCell(business.status)}</span>
          {business.status === "suspended" && business.suspensionReason ? <span className={styles.note}>{business.suspensionReason}</span> : null}
        </span>
      ),
    },
    { key: "dates", header: copy.dates, cell: (business) => dateCell([serviceLine(business), dateLine(copy.activated, business.activatedAt)]) },
  );
  const projectColumns: Column<ProjectDto>[] = [
    { key: "name", header: copy.project, primary: true, cell: (project) => <span className={styles.name}>{project.name}</span> },
    { key: "business", header: copy.business, hideLabelInCard: queue, cell: (project) => businessName(project.businessId) },
    { key: "requester", header: copy.requestedBy, hideLabelInCard: queue, cell: (project) => requesterEmail(project.requesterId) },
  ];
  if (!queue) projectColumns.push({ key: "status", header: copy.status, cell: (project) => statusCell(project.status) });
  projectColumns.push({
    key: "dates",
    header: copy.dates,
    hideLabelInCard: queue,
    cell: (project) => dateCell([dateLine(copy.requested, project.createdAt), dateLine(copy.activated, project.activatedAt), dateLine(copy.reviewed, project.reviewedAt)]),
  });
  const administratorColumns: Column<PlatformAdministratorDto>[] = [
    { key: "person", header: copy.administrator, primary: true, cell: (administrator) => <span className={styles.name}>{personName(administrator)}</span> },
    {
      key: "business",
      header: copy.business,
      hideLabelInCard: queue,
      cell: (administrator) => (
        <span className={styles.cell}>
          <span>{businessName(administrator.businessId)}</span>
          {administrator.businessStatus !== "active" ? <span className={styles.note}>{statusLabel(administrator.businessStatus)}</span> : null}
        </span>
      ),
    },
    { key: "role", header: copy.role, hideLabelInCard: queue, cell: (administrator) => humanLabel("role", administrator.role, locale) },
  ];
  if (!queue) administratorColumns.push({ key: "status", header: copy.status, cell: (administrator) => statusCell(administrator.status) });

  const matches = (filter: string, value: string) => filter === "all" || filter === value;
  const pendingRows = {
    businesses: summary.businesses.filter((business) => business.status === "pending"),
    projects: summary.projects.filter((project) => project.status === "pending"),
    administrators: summary.administrators.filter((administrator) => administrator.status === "pending"),
  };

  const businessTable = (rows: PlatformBusinessDto[], caption: string, hideCaption: boolean, empty: ReactNode) => (
    <DataTable
      caption={caption}
      captionHidden={hideCaption}
      columns={businessColumns}
      rows={byPendingThenName(rows, (business) => business.status === "pending", (business) => business.name, locale)}
      rowKey={(business) => business.id}
      actionsHeader={copy.actions}
      actions={(business) => rowActions("business", business.id, business.name, actionsForBusiness(business))}
      empty={empty}
    />
  );
  const projectTable = (rows: ProjectDto[], caption: string, hideCaption: boolean, empty: ReactNode) => (
    <DataTable
      caption={caption}
      captionHidden={hideCaption}
      columns={projectColumns}
      rows={byPendingThenName(rows, (project) => project.status === "pending", (project) => project.name, locale)}
      rowKey={(project) => project.id}
      actionsHeader={copy.actions}
      actions={(project) => rowActions("project", project.id, project.name, actionsForProject(project))}
      empty={empty}
    />
  );
  const administratorTable = (rows: PlatformAdministratorDto[], caption: string, hideCaption: boolean, empty: ReactNode) => (
    <DataTable
      caption={caption}
      captionHidden={hideCaption}
      columns={administratorColumns}
      rows={byPendingThenName(rows, (administrator) => administrator.status === "pending", personName, locale)}
      rowKey={(administrator) => administrator.membershipId}
      actionsHeader={copy.actions}
      actions={(administrator) => rowActions("administrator", administrator.membershipId, personName(administrator), actionsForAdministrator(administrator))}
      empty={empty}
    />
  );

  // ---------------------------------------------------------------- pages

  const titles: Record<AdminSection, string> = { all: copy.title, businesses: copy.businesses, projects: copy.projects, administrators: copy.administrators };

  const localeQuery = (status?: string) => `?${new URLSearchParams({ ...(status ? { status } : {}), locale }).toString()}`;
  const summaryLinks = [
    { href: `/admin/businesses${localeQuery("pending")}`, total: summary.counts.businesses, name: copy.businesses, waiting: summary.counts.pendingBusinesses },
    { href: `/admin/projects${localeQuery("pending")}`, total: summary.counts.projects, name: copy.projects, waiting: summary.counts.pendingProjects },
    { href: `/admin/administrators${localeQuery("pending")}`, total: summary.counts.administrators, name: copy.businessAdministrators, waiting: summary.counts.pendingAdministrators },
    { href: `/admin/administrators${localeQuery()}`, total: summary.counts.platformAdministrators, name: copy.platformAdministrators, waiting: null },
  ];

  const waitingTotal = pendingRows.businesses.length + pendingRows.projects.length + pendingRows.administrators.length;

  const businessRows = summary.businesses.filter((business) => matches(filters.businesses, business.status));
  const projectRows = summary.projects.filter((project) => matches(filters.projects, project.status));
  const platformAdministratorRows = summary.platformAdministrators.filter((administrator) => matches(filters.platformAdministrators, administrator.isActive ? "active" : "inactive"));
  const administratorRows = summary.administrators.filter((administrator) => matches(filters.administrators, administrator.status));

  const dialogShown = dialog ?? lastDialog.current;
  const dialogTexts = copy.dialog as Record<string, Record<string, string>>;

  return (
    <div className="lh-page">
      <PageHeader title={titles[section]} />

      {queue ? (
        <>
          {waitingTotal === 0 ? <EmptyState tone="done" title={copy.nothingWaiting} /> : (
            <section className={styles.section} aria-labelledby="platform-waiting-title">
              <h2 className={styles.sectionTitle} id="platform-waiting-title">{copy.waitingTitle} ({waitingTotal})</h2>
              {pendingRows.businesses.length > 0 ? businessTable(pendingRows.businesses, copy.businesses, false, null) : null}
              {pendingRows.projects.length > 0 ? projectTable(pendingRows.projects, copy.projects, false, null) : null}
              {pendingRows.administrators.length > 0 ? administratorTable(pendingRows.administrators, copy.administrators, false, null) : null}
            </section>
          )}

          <ul className={styles.totals}>
            {summaryLinks.map((item) => (
              <li key={item.href}>
                <Link className={styles.totalLink} href={item.href}>
                  <span>{item.total} {item.name}</span>
                  {item.waiting ? <span className={styles.totalWaiting}>· {copy.waitingCount.replace("{count}", String(item.waiting))}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {section === "businesses" ? (
        <div className={styles.section}>
          {chips(BUSINESS_STATUSES, summary.businesses.map((business) => business.status), filters.businesses, (next) => setFilters((current) => ({ ...current, businesses: next })))}
          {businessTable(businessRows, copy.businesses, true, emptyFor(copy.emptyBusinesses, copy.businessSectionDescription, filters.businesses, () => setFilters((current) => ({ ...current, businesses: "all" }))))}
        </div>
      ) : null}

      {section === "projects" ? (
        <div className={styles.section}>
          {chips(PROJECT_STATUSES, summary.projects.map((project) => project.status), filters.projects, (next) => setFilters((current) => ({ ...current, projects: next })))}
          {projectTable(projectRows, copy.projects, true, emptyFor(copy.emptyProjects, copy.projectSectionDescription, filters.projects, () => setFilters((current) => ({ ...current, projects: "all" }))))}
        </div>
      ) : null}

      {section === "administrators" ? (
        <>
          <section className={styles.section} aria-labelledby="platform-business-administrators-title">
            <h2 className={styles.sectionTitle} id="platform-business-administrators-title">{copy.businessAdministrators}</h2>
            {summary.administrators.length === 0 ? <p className={styles.sectionText}>{copy.emptyAdministrators}</p> : (
              <>
                {chips(ADMINISTRATOR_STATUSES, summary.administrators.map((administrator) => administrator.status), filters.administrators, (next) => setFilters((current) => ({ ...current, administrators: next })))}
                {administratorTable(administratorRows, copy.administrators, true, emptyFor(copy.emptyAdministrators, copy.administratorSectionDescription, filters.administrators, () => setFilters((current) => ({ ...current, administrators: "all" }))))}
              </>
            )}
          </section>

          <section className={styles.section} aria-labelledby="platform-administrators-title">
            <div className={styles.sectionHead}>
              <h2 className={styles.sectionTitle} id="platform-administrators-title">{copy.platformAdministrators}</h2>
              <span className={styles.count}>{summary.platformAdministrators.length}</span>
            </div>
            {chips(PLATFORM_ADMINISTRATOR_STATUSES, summary.platformAdministrators.map((administrator) => (administrator.isActive ? "active" : "inactive")), filters.platformAdministrators, (next) => setFilters((current) => ({ ...current, platformAdministrators: next })))}
            {platformAdministratorRows.length === 0
              ? emptyFor(copy.emptyPlatformAdministrators, copy.platformAdministratorSectionDescription, filters.platformAdministrators, () => setFilters((current) => ({ ...current, platformAdministrators: "all" })))
              : (
                <Rows labelledBy="platform-administrators-title">
                  {byPendingThenName(platformAdministratorRows, (administrator) => isMe(administrator.email), (administrator) => administrator.email, locale).map((administrator) => (
                    <Row
                      key={administrator.id}
                      title={administrator.email}
                      detail={administrator.userId ? undefined : copy.unlinked}
                      badge={!administrator.isActive ? <Badge tone="neutral">{copy.inactive}</Badge> : isMe(administrator.email) ? <Badge tone="neutral">{copy.you}</Badge> : undefined}
                      action={administrator.isActive ? (
                        <Button
                          variant="quiet"
                          onClick={() => openAction("platformAdministrator", administrator.id, administrator.email, "remove")}
                          disabled={busy}
                          aria-label={`${copy.remove} ${administrator.email}`}
                        >
                          {copy.remove}
                        </Button>
                      ) : undefined}
                    />
                  ))}
                </Rows>
              )}
          </section>

          <details className="lh-disclosure">
            <summary>{copy.addAdministrator}</summary>
            <div className={styles.section}>
              <p className={styles.sectionText}>{copy.platformAdministratorSectionDescription}</p>
              <form className={styles.addForm} onSubmit={(event) => void addPlatformAdministrator(event)} noValidate>
                <div className={styles.addFields}>
                  <Field label={copy.email} error={emailError}>
                    {(control) => <TextInput {...control} ref={emailRef} type="email" value={platformAdminEmail} maxLength={320} autoComplete="off" onChange={(event) => setPlatformAdminEmail(event.target.value)} />}
                  </Field>
                  <Field label={copy.reason} error={reasonError}>
                    {(control) => <TextInput {...control} ref={reasonRef} value={platformAdminReason} maxLength={1000} onChange={(event) => setPlatformAdminReason(event.target.value)} />}
                  </Field>
                </div>
                <div className={styles.addActions}>
                  {formError ? <Notice tone="error">{formError}</Notice> : null}
                  <Button type="submit" variant="primary" disabled={busy}>{copy.addButton}</Button>
                </div>
              </form>
            </div>
          </details>
        </>
      ) : null}

      {dialogShown ? (
        <AdminActionDialog
          open={dialog !== null}
          title={dialogTexts.title[dialogShown.action].replace("{name}", dialogShown.name)}
          body={dialogTexts[dialogShown.kind][dialogShown.kind === "platformAdministrator" && isMe(dialogShown.name) ? "removeSelf" : dialogShown.action].replace("{name}", dialogShown.name)}
          verb={actionLabel(dialogShown.action)}
          tone={DANGER_ACTIONS.has(dialogShown.action) ? "danger" : "default"}
          withDate={dialogShown.kind === "business" && dialogShown.action === "approve"}
          defaultReason={dialogShown.action === "approve" ? copy.approvedReason : dialogShown.action === "reactivate" ? copy.reactivatedReason : undefined}
          busy={busy}
          error={dialogError}
          copy={copy}
          onSubmit={(values) => { if (!busy) void submitAction(values); }}
          onCancel={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}
