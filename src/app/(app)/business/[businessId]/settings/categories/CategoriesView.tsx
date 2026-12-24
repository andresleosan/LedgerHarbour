"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { Badge, Button, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, TextInput, focusFirstInvalid, useConfirm, useToast } from "@/ui/primitives";
import { humanLabel, labelFrom } from "@/ui/labels/human-label";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { InlineRename } from "../_lib/InlineRename";
import type { PageAccess } from "../_lib/page-access";
import s from "../_lib/settings.module.css";

type Category = { id: string; name: string; isActive: boolean };
type ErrorPayload = { error?: { code?: string } };
type Copy = typeof messages.en.categories;
type Busy = { kind: "create" } | { kind: "rename" | "toggle"; id: string } | null;

const fill = (text: string, name: string) => text.replace("{name}", () => name);
const isAccessCode = (code: string | undefined) => code === "BUSINESS_ACCESS_DENIED" || code === "INSUFFICIENT_CAPABILITY";
/** A name problem belongs to the name field; every other failure is a notice above the button that failed. */
const isNameCode = (code: string | undefined) => code === "CATEGORY_NAME_CONFLICT" || code === "CATEGORY_REPOSITORY_CONFLICT" || code === "INVALID_CATEGORY";

function messageForError(code: string | undefined, copy: Copy): string {
  if (code === "CATEGORY_NAME_CONFLICT" || code === "CATEGORY_REPOSITORY_CONFLICT") return copy.conflictError;
  if (code === "INVALID_CATEGORY") return copy.invalidError;
  if (isAccessCode(code)) return copy.accessError;
  if (code === "INACTIVE_BUSINESS") return copy.inactiveError;
  if (code === "CATEGORY_NOT_FOUND") return copy.notFoundError;
  return copy.networkError;
}

class ApiError extends Error {
  constructor(readonly code: string | undefined) { super(code); }
}

export default function CategoriesView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].categories;
  const toast = useToast();
  const confirm = useConfirm();
  const ids = useId();
  const listTitleId = `${ids}-list`;
  const formRef = useRef<HTMLFormElement>(null);
  const api = `/api/businesses/${businessId}/categories`;

  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string; field: boolean } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [denied, setDenied] = useState<string | null>(null);

  const readOnly = (access !== null && !access.canEdit) || denied !== null;

  const load = useCallback(async (quiet = false) => {
    try {
      const response = await fetch(api);
      const payload = await response.json() as Category[] & ErrorPayload;
      if (!response.ok) throw new ApiError(payload.error?.code);
      setCategories((payload as Category[]).map((category) => ({ ...category, name: labelFrom(copy.standard, category.name, category.name) })));
      setLoadError(null);
    } catch (cause) {
      if (!quiet) setLoadError(messageForError(cause instanceof ApiError ? cause.code : undefined, copy));
    }
  }, [api, copy]);

  useEffect(() => { void load(); }, [load]);

  const retry = () => { setLoadError(null); setCategories(null); void load(); };

  const send = async (method: "POST" | "PATCH", body: Record<string, unknown>): Promise<Category> => {
    const response = await fetch(api, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const payload = await response.json() as Category & ErrorPayload;
    if (!response.ok) throw new ApiError(payload.error?.code);
    return payload;
  };

  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submittedName = String(new FormData(event.currentTarget).get("categoryName") ?? "").trim();
    setBusy({ kind: "create" }); setNameError(null); setFormError(null);
    try {
      await send("POST", { name: submittedName });
      setName("");
      await load();
      toast.show({ message: fill(copy.added, submittedName) });
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      const message = cause instanceof ApiError ? messageForError(code, copy) : messages[locale].ui.common.offline;
      if (isAccessCode(code)) setDenied(message);
      if (isNameCode(code)) {
        setNameError(message);
        requestAnimationFrame(() => { if (formRef.current) focusFirstInvalid(formRef.current); });
      } else {
        setFormError(message);
        // Without an answer it may have been saved: the list below says so.
        if (!(cause instanceof ApiError)) void load(true);
      }
    } finally {
      setBusy(null);
    }
  };

  const mutate = async (category: Category, change: { name: string } | { isActive: boolean }): Promise<boolean> => {
    const renaming = "name" in change;
    setBusy({ kind: renaming ? "rename" : "toggle", id: category.id }); setRowError(null);
    try {
      await send("PATCH", { categoryId: category.id, ...change });
      await load();
      if ("name" in change) toast.show({ message: fill(copy.renamed, change.name) });
      else toast.show({ message: fill(change.isActive ? copy.resumed : copy.stopped, category.name) });
      return true;
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      const message = messageForError(code, copy);
      if (isAccessCode(code)) setDenied(message);
      setRowError({ id: category.id, message, field: renaming && isNameCode(code) });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const saveRename = async (category: Category, nextName: string) => {
    if (nextName === category.name) { setEditingId(null); setRowError(null); return; }
    if (!nextName) { setRowError({ id: category.id, message: copy.invalidError, field: true }); return; }
    if (await mutate(category, { name: nextName })) setEditingId(null);
  };

  const stop = async (category: Category) => {
    const ok = await confirm({
      title: fill(copy.confirmStopTitle, category.name),
      body: copy.confirmDeactivate,
      confirmLabel: copy.deactivate,
      cancelLabel: copy.cancel,
      tone: "default",
    });
    if (ok) await mutate(category, { isActive: false });
  };

  const list = categories ?? [];
  const role = access ? humanLabel("role", access.role, locale) : humanLabel("role", "", locale);

  return (
    <div className={s.page}>
      <PageHeader title={copy.title} description={copy.description} />
      {readOnly ? <Notice tone="info">{access && !access.canEdit ? copy.readOnly.replace("{role}", role) : denied}</Notice> : null}
      {loadError !== null ? (
        <ErrorState title={copy.loadError} body={loadError} retry={{ label: copy.retry, onClick: retry }} />
      ) : categories === null ? (
        <LoadingState label={copy.title} />
      ) : (
        <>
          {readOnly ? null : (
            <section className="lh-card" aria-labelledby={`${ids}-add`}>
              <form className={s.section} ref={formRef} noValidate onSubmit={(event) => void create(event)}>
                <h2 id={`${ids}-add`}>{copy.addTitle}</h2>
                {formError ? <Notice tone="error">{formError}</Notice> : null}
                <div className={s.inlineAdd}>
                  <Field label={copy.nameLabel} hint={copy.nameHint} error={nameError}>
                    {(control) => <TextInput {...control} name="categoryName" value={name} autoComplete="off" onChange={(event) => setName(event.target.value)} />}
                  </Field>
                  <Button variant="primary" type="submit" busy={busy?.kind === "create"} busyLabel={copy.creating}>{copy.create}</Button>
                </div>
              </form>
            </section>
          )}
          <section className="lh-card" aria-labelledby={listTitleId}>
            <div className={s.section}>
              <h2 id={listTitleId}>{copy.listTitle}</h2>
              {list.length === 0 ? <EmptyState title={copy.emptyTitle} body={copy.empty} /> : (
                <ul className={s.rows} aria-labelledby={listTitleId}>
                  {list.map((category) => {
                    const editing = editingId === category.id;
                    const triggerId = `${ids}-rename-${category.id}`;
                    const error = rowError?.id === category.id ? rowError : null;
                    return (
                      <li className={s.row} key={category.id}>
                        <div className={s.rowMain}>
                          <p className={s.rowTitle}>{category.name}</p>
                          <Badge tone={category.isActive ? "positive" : "neutral"}>{category.isActive ? copy.active : copy.inactive}</Badge>
                        </div>
                        {editing ? (
                          <InlineRename
                            label={fill(copy.newName, category.name)}
                            initial={category.name}
                            maxLength={100}
                            busy={busy?.kind === "rename" && busy.id === category.id}
                            error={error?.field ? error.message : null}
                            saveLabel={copy.save}
                            cancelLabel={copy.cancel}
                            triggerId={triggerId}
                            onSave={(next) => void saveRename(category, next)}
                            onCancel={() => { setEditingId(null); setRowError(null); }}
                          />
                        ) : readOnly ? null : (
                          <div className={s.errorSlot}>
                            {error && !error.field ? <Notice tone="error">{error.message}</Notice> : null}
                            <div className="lh-row-actions">
                              <Button id={triggerId} aria-label={fill(copy.renameFor, category.name)} onClick={() => { setRowError(null); setEditingId(category.id); }}>{copy.rename}</Button>
                              {category.isActive ? (
                                <Button aria-label={`${copy.deactivate} ${category.name}`} busy={busy?.kind === "toggle" && busy.id === category.id} onClick={() => void stop(category)}>{copy.deactivate}</Button>
                              ) : (
                                <Button aria-label={`${copy.activate} ${category.name}`} busy={busy?.kind === "toggle" && busy.id === category.id} onClick={() => void mutate(category, { isActive: true })}>{copy.activate}</Button>
                              )}
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
