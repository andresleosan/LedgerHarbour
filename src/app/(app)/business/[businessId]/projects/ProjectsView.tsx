"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { t } from "@/modules/experience/text";
import { formatDate } from "@/ui/format";
import { humanLabel, labelFrom } from "@/ui/labels/human-label";
import { Badge, Button, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, TextInput, focusFirstInvalid, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { PageAccess } from "../settings/_lib/page-access";
import s from "../settings/_lib/settings.module.css";

type Project = {
  id: string;
  name: string;
  status: "pending" | "active" | "rejected" | "suspended";
  statusReason: string | null;
  createdAt: string;
};

const STATUS_TONE = { pending: "warning", active: "positive", rejected: "negative", suspended: "neutral" } as const;

export default function ProjectsView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale } = useUrlLocale();
  const toast = useToast();
  const ids = useId();
  const listTitleId = `${ids}-list`;
  const formRef = useRef<HTMLFormElement>(null);
  const tp = (key: string, params?: Record<string, string | number>) => t(locale, `members.projects.${key}`, params);

  const [name, setName] = useState("");
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  // The projects list is refused to some roles; the page then shows only the read-only notice.
  const [listHidden, setListHidden] = useState(false);

  const readOnly = (access !== null && !access.canEdit) || denied;

  const load = useCallback(async () => {
    // The server refuses the list to roles that cannot edit, so a known read-only role is not asked at all.
    if (access && !access.canEdit) { setProjects([]); setListHidden(true); return; }
    try {
      const response = await fetch(`/api/businesses/${businessId}/projects`, { cache: "no-store" });
      const payload = await response.json() as { projects?: Project[] };
      if (response.status === 403) { setDenied(true); setProjects([]); setListHidden(true); return; }
      if (!response.ok) throw new Error("load");
      setProjects(payload.projects ?? []);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [businessId, access]);

  useEffect(() => { void load(); }, [load]);

  const retry = () => { setLoadFailed(false); setProjects(null); void load(); };

  const close = () => { setAsking(false); setName(""); setNameError(null); setFormError(null); requestAnimationFrame(() => document.getElementById("project-ask")?.focus()); };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNameError(null); setFormError(null);
    if (!name.trim()) {
      setNameError(tp("invalid"));
      requestAnimationFrame(() => { if (formRef.current) focusFirstInvalid(formRef.current); });
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/businesses/${businessId}/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        if (response.status === 403) setDenied(true);
        throw new Error("submit");
      }
      const requested = name.trim();
      close();
      await load();
      toast.show({ message: tp("sent", { name: requested }) });
    } catch {
      setFormError(tp("submitError"));
    } finally {
      setBusy(false);
    }
  };

  const statusWords = {
    pending: tp("status.pending"),
    active: tp("status.active"),
    rejected: tp("status.rejected"),
    suspended: tp("status.suspended"),
  };
  const askButton = <Button id="project-ask" onClick={() => setAsking(true)}>{tp("addTitle")}</Button>;
  const role = humanLabel("role", access?.role ?? "", locale);

  return (
    <div className="lh-page">
      <PageHeader title={tp("title")} description={tp("description")} />
      {readOnly ? <Notice tone="info">{tp("readOnly", { role })}</Notice> : null}
      {listHidden ? null : loadFailed ? (
        <ErrorState title={tp("loadError")} retry={{ label: tp("retry"), onClick: retry }} />
      ) : projects === null ? (
        <LoadingState label={tp("title")} />
      ) : (
        <>
          {projects.length === 0 ? asking ? null : <EmptyState title={tp("emptyTitle")} body={tp("empty")} action={readOnly ? undefined : askButton} /> : (
            <section className="lh-card" aria-labelledby={listTitleId}>
              <div className={s.section}>
                <h2 id={listTitleId}>{tp("listTitle")}</h2>
                <ul className={s.rows} aria-labelledby={listTitleId}>
                    {projects.map((project) => (
                      <li className={`${s.row} project-row`} key={project.id}>
                        <div className={s.rowMain}>
                          <h3 className={s.rowTitle}>{project.name}</h3>
                          <p className={s.rowMeta}>{tp("askedOn", { date: formatDate(project.createdAt.slice(0, 10), locale) })}</p>
                          {project.statusReason ? <p className={s.rowMeta}>{project.statusReason}</p> : null}
                        </div>
                        <span className="project-status">
                          <Badge tone={STATUS_TONE[project.status] ?? "neutral"}>{labelFrom(statusWords, project.status, tp("status.unknown"))}</Badge>
                        </span>
                      </li>
                    ))}
                  </ul>
                {readOnly || asking ? null : <div>{askButton}</div>}
              </div>
            </section>
          )}
          {readOnly || !asking ? null : (
            <section className="lh-card" aria-labelledby={`${ids}-add`}>
              <form className={`${s.section} lh-measure`} ref={formRef} noValidate onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.preventDefault(); close(); } }} onSubmit={(event) => void submit(event)}>
                <h2 id={`${ids}-add`}>{tp("addTitle")}</h2>
                {formError ? <Notice tone="error">{formError}</Notice> : null}
                <Field label={tp("label")} hint={tp("hint")} error={nameError}>
                  {(control) => <TextInput {...control} autoFocus value={name} autoComplete="off" onChange={(event) => setName(event.target.value)} />}
                </Field>
                <div className="lh-actions">
                  <Button variant="primary" type="submit" busy={busy} busyLabel={tp("submitting")}>{tp("submit")}</Button>
                  <Button disabled={busy} onClick={close}>{messages[locale].ui.common.cancel}</Button>
                </div>
              </form>
            </section>
          )}
        </>
      )}
    </div>
  );
}
