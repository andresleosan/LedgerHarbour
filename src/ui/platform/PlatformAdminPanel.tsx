"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { PlatformAdminMemberDto, PlatformAdministratorDto, PlatformBusinessDto } from "@/modules/platform/platform-service";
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
import { Button } from "@/ui/primitives/Button";
import { Chips } from "@/ui/primitives/Chips";
import { DataTable, type Column } from "@/ui/primitives/DataTable";
import { Field } from "@/ui/primitives/Field";
import { Notice } from "@/ui/primitives/Notice";
import { PageHeader } from "@/ui/primitives/PageHeader";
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
}

const DANGER_ACTIONS: ReadonlySet<Action> = new Set(["reject", "suspend", "revoke", "remove"]);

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

export default function PlatformAdminPanel({ summary, locale, section = "all", initialStatus = "all" }: PlatformAdminPanelProps) {
  const router = useRouter();
  const toast = useToast();
  const copy = messages[locale].platform;
  const onSection = section !== "all";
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

  const openAction = (kind: Kind, id: string, name: string, action: Action) => {
    setDialogError(null);
    setDialog({ kind, id, name, action });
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
      toast.show({ message: copy.saved });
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

  const chips = (statuses: readonly string[], value: string, onChange: (next: string) => void) => (
    <Chips
      label={copy.filterLabel}
      options={[{ value: "all", label: copy.showAll }, ...statuses.map((status) => ({ value: status, label: statusLabel(status) }))]}
      value={value}
      onChange={onChange}
    />
  );

  // ---------------------------------------------------------------- tables

  const businessColumns: Column<PlatformBusinessDto>[] = [
    { key: "name", header: copy.business, primary: true, cell: (business) => <span className={styles.name}>{business.name}</span> },
    { key: "requester", header: copy.requestedBy, cell: (business) => requesterEmail(business.requesterId) },
    { key: "status", header: copy.status, cell: (business) => statusCell(business.status) },
    {
      key: "dates",
      header: copy.dates,
      cell: (business) => business.status === "pending"
        ? <span className={styles.note}>{copy.waitingDecision}</span>
        : dateCell([dateLine(copy.activated, business.activatedAt), dateLine(copy.serviceExpires, business.serviceExpiresAt)]),
    },
  ];
  const projectColumns: Column<ProjectDto>[] = [
    { key: "name", header: copy.project, primary: true, cell: (project) => <span className={styles.name}>{project.name}</span> },
    { key: "business", header: copy.business, cell: (project) => businessName(project.businessId) },
    { key: "requester", header: copy.requestedBy, cell: (project) => requesterEmail(project.requesterId) },
    { key: "status", header: copy.status, cell: (project) => statusCell(project.status) },
    { key: "dates", header: copy.dates, cell: (project) => dateCell([dateLine(copy.requested, project.createdAt), dateLine(copy.activated, project.activatedAt), dateLine(copy.reviewed, project.reviewedAt)]) },
  ];
  const platformAdministratorColumns: Column<PlatformAdminMemberDto>[] = [
    { key: "email", header: copy.email, primary: true, cell: (administrator) => <span className={styles.name}>{administrator.email}</span> },
    { key: "status", header: copy.status, cell: (administrator) => statusCell(administrator.isActive ? "active" : "inactive") },
    { key: "signIn", header: copy.signIn, cell: (administrator) => administrator.userId ? copy.linked : copy.unlinked },
  ];
  const administratorColumns: Column<PlatformAdministratorDto>[] = [
    { key: "person", header: copy.administrator, primary: true, cell: (administrator) => <span className={styles.name}>{personName(administrator)}</span> },
    {
      key: "business",
      header: copy.business,
      cell: (administrator) => (
        <span className={styles.cell}>
          <span>{businessName(administrator.businessId)}</span>
          {administrator.businessStatus !== "active" ? <span className={styles.note}>{statusLabel(administrator.businessStatus)}</span> : null}
        </span>
      ),
    },
    { key: "role", header: copy.role, cell: (administrator) => humanLabel("role", administrator.role, locale) },
    { key: "status", header: copy.status, cell: (administrator) => statusCell(administrator.status) },
  ];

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
  const descriptions: Record<AdminSection, string> = {
    all: copy.description,
    businesses: copy.businessSectionDescription,
    projects: copy.projectSectionDescription,
    administrators: copy.administratorSectionDescription,
  };

  const localeQuery = (status?: string) => `?${new URLSearchParams({ ...(status ? { status } : {}), locale }).toString()}`;
  const summaryLinks = [
    { href: `/admin/businesses${localeQuery("pending")}`, total: summary.counts.businesses, name: copy.businesses, waiting: summary.counts.pendingBusinesses },
    { href: `/admin/projects${localeQuery("pending")}`, total: summary.counts.projects, name: copy.projects, waiting: summary.counts.pendingProjects },
    { href: `/admin/administrators${localeQuery("pending")}`, total: summary.counts.administrators, name: copy.businessAdministrators, waiting: summary.counts.pendingAdministrators },
    { href: `/admin/administrators${localeQuery()}`, total: summary.counts.platformAdministrators, name: copy.platformAdministrators, waiting: null },
  ];

  const nothingWaiting = pendingRows.businesses.length + pendingRows.projects.length + pendingRows.administrators.length === 0;

  const businessRows = summary.businesses.filter((business) => matches(filters.businesses, business.status));
  const projectRows = summary.projects.filter((project) => matches(filters.projects, project.status));
  const platformAdministratorRows = summary.platformAdministrators.filter((administrator) => matches(filters.platformAdministrators, administrator.isActive ? "active" : "inactive"));
  const administratorRows = summary.administrators.filter((administrator) => matches(filters.administrators, administrator.status));

  const dialogShown = dialog ?? lastDialog.current;
  const dialogTexts = copy.dialog as Record<string, Record<string, string>>;

  return (
    <div className={styles.panel}>
      <PageHeader title={titles[section]} description={descriptions[section]} />

      {section === "all" ? (
        <>
          <ul className={styles.summary}>
            {summaryLinks.map((item) => (
              <li key={item.href}>
                <Link className={styles.summaryLink} href={item.href}>
                  <span className={styles.summaryTotal}>{item.total}</span>
                  <span className={styles.summaryName}>{item.name}</span>
                  {item.waiting === null ? null : (
                    <span className={`${styles.summaryWaiting} ${item.waiting > 0 ? styles.summaryPending : ""}`}>{copy.waitingCount.replace("{count}", String(item.waiting))}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>

          <section className={styles.section} aria-labelledby="platform-waiting-title">
            <h2 className={styles.sectionTitle} id="platform-waiting-title">{copy.waitingTitle}</h2>
            {nothingWaiting ? <EmptyState title={copy.nothingWaiting} body={copy.description} /> : null}
            {pendingRows.businesses.length > 0 ? businessTable(pendingRows.businesses, copy.businesses, false, null) : null}
            {pendingRows.projects.length > 0 ? projectTable(pendingRows.projects, copy.projects, false, null) : null}
            {pendingRows.administrators.length > 0 ? administratorTable(pendingRows.administrators, copy.administrators, false, null) : null}
          </section>
        </>
      ) : null}

      {section === "businesses" ? (
        <div className={styles.section}>
          {chips(BUSINESS_STATUSES, filters.businesses, (next) => setFilters((current) => ({ ...current, businesses: next })))}
          {businessTable(businessRows, copy.businesses, true, emptyFor(copy.emptyBusinesses, copy.businessSectionDescription, filters.businesses, () => setFilters((current) => ({ ...current, businesses: "all" }))))}
        </div>
      ) : null}

      {section === "projects" ? (
        <div className={styles.section}>
          {chips(PROJECT_STATUSES, filters.projects, (next) => setFilters((current) => ({ ...current, projects: next })))}
          {projectTable(projectRows, copy.projects, true, emptyFor(copy.emptyProjects, copy.projectSectionDescription, filters.projects, () => setFilters((current) => ({ ...current, projects: "all" }))))}
        </div>
      ) : null}

      {section === "administrators" ? (
        <>
          <section className={`lh-card ${styles.section}`} aria-labelledby="platform-administrators-title">
            <div className={styles.sectionHead}>
              <h2 className={styles.sectionTitle} id="platform-administrators-title">{copy.platformAdministrators}</h2>
              <span className={styles.count}>{platformAdministratorRows.length}</span>
            </div>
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
                <Button type="submit" variant="primary" disabled={busy}>{copy.addAdministrator}</Button>
              </div>
            </form>
            {chips(PLATFORM_ADMINISTRATOR_STATUSES, filters.platformAdministrators, (next) => setFilters((current) => ({ ...current, platformAdministrators: next })))}
            <DataTable
              caption={copy.platformAdministrators}
              captionHidden
              columns={platformAdministratorColumns}
              rows={byPendingThenName(platformAdministratorRows, () => false, (administrator) => administrator.email, locale)}
              rowKey={(administrator) => administrator.id}
              actionsHeader={copy.actions}
              actions={(administrator) => rowActions("platformAdministrator", administrator.id, administrator.email, administrator.isActive ? ["remove"] : [])}
              empty={emptyFor(copy.emptyPlatformAdministrators, copy.platformAdministratorSectionDescription, filters.platformAdministrators, () => setFilters((current) => ({ ...current, platformAdministrators: "all" })))}
            />
          </section>

          <section className={`lh-card ${styles.section}`} aria-labelledby="platform-business-administrators-title">
            <div className={styles.sectionHead}>
              <h2 className={styles.sectionTitle} id="platform-business-administrators-title">{copy.businessAdministrators}</h2>
              <span className={styles.count}>{administratorRows.length}</span>
            </div>
            {chips(ADMINISTRATOR_STATUSES, filters.administrators, (next) => setFilters((current) => ({ ...current, administrators: next })))}
            {administratorTable(administratorRows, copy.administrators, true, emptyFor(copy.emptyAdministrators, copy.administratorSectionDescription, filters.administrators, () => setFilters((current) => ({ ...current, administrators: "all" }))))}
          </section>
        </>
      ) : null}

      {dialogShown ? (
        <AdminActionDialog
          open={dialog !== null}
          title={dialogTexts.title[dialogShown.action].replace("{name}", dialogShown.name)}
          body={dialogTexts[dialogShown.kind][dialogShown.action].replace("{name}", dialogShown.name)}
          verb={actionLabel(dialogShown.action)}
          tone={DANGER_ACTIONS.has(dialogShown.action) ? "danger" : "default"}
          withDate={dialogShown.kind === "business" && dialogShown.action === "approve"}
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
