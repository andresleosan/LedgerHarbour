"use client";

import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";
import { isStandardHeading } from "@/modules/accounting/standard-heading";
import { humanLabel } from "@/ui/labels/human-label";
import { Button, ButtonLink, EmptyState, ErrorState, Field, focusFirstInvalid, LoadingState, Notice, PageHeader, TextInput, useToast } from "@/ui/primitives";
import { UseStandardCategories } from "@/ui/standard-categories/UseStandardCategories";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { headingErrorFor, HeadingsList } from "../_lib/HeadingsList";
import type { PageAccess } from "../_lib/page-access";
import s from "../_lib/settings.module.css";
import { OldInvoiceLabels } from "./OldInvoiceLabels";

const GROUPS: HeadingGroup[] = ["expenses", "cost_of_sales", "income", "assets", "liabilities", "equity"];
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
const inUse = (heading: AccountHeading) => heading.isActive && !heading.blockedReason;
/** A line of the workbook nobody has named yet: the same rule the server uses to give a new category its place. */
const isSpare = (heading: AccountHeading) => !isStandardHeading(heading) && heading.group === "expenses" && !heading.isActive && !heading.blockedReason
  && heading.displayName === heading.templateValue.trim() && /^\d{0,3}[a-z]?$/i.test(heading.displayName);

export default function CategoriesView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].categories;
  const headingCopy = messages[locale].workbookSettings;
  const standard = messages[locale].standardCategories;
  const toast = useToast();
  const api = `/api/businesses/${businessId}/headings`;
  const formRef = useRef<HTMLFormElement>(null);
  const [headings, setHeadings] = useState<AccountHeading[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [denied, setDenied] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ place: "name" | "form"; message: string } | null>(null);

  const load = async () => {
    try {
      const response = await fetch(api);
      if (!response.ok) throw new Error();
      setHeadings(await response.json() as AccountHeading[]);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => { void load(); }, [businessId]);

  const all = headings ?? [];
  const readOnly = (access !== null && !access.canEdit) || denied;
  const hasWorkbook = all.some((heading) => !isStandardHeading(heading));
  const spare = all.filter(isSpare).length;
  const notInUse = all.filter((heading) => !inUse(heading));

  const close = () => { setAdding(false); setName(""); setError(null); requestAnimationFrame(() => document.getElementById("category-add")?.focus()); };
  const failName = (message: string) => { setError({ place: "name", message }); requestAnimationFrame(() => { if (formRef.current) focusFirstInvalid(formRef.current); }); };

  const add = async () => {
    const clean = name.trim();
    if (!clean) { failName(copy.invalidError); return; }
    setBusy(true); setError(null);
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: clean, locale }) });
      const payload = await response.json() as AccountHeading & { error?: { code?: string } };
      if (!response.ok) {
        const code = payload.error?.code;
        if (response.status === 403) setDenied(true);
        if (code === "INVALID_REQUEST") failName(headingCopy.invalidNameError);
        else setError({ place: "form", message: code === "NOT_FOUND" ? copy.noSpare : headingErrorFor(code, headingCopy) });
        return;
      }
      const already = all.some((heading) => heading.id === payload.id && inUse(heading));
      await load();
      close();
      toast.show({ message: fill(already ? copy.already : copy.added, { name: payload.displayName }), tone: already ? "info" : "success" });
    } catch {
      setError({ place: "form", message: messages[locale].ui.common.offline });
      // Without an answer it may have been saved: the list below says so.
      void load();
    } finally {
      setBusy(false);
    }
  };

  const list = (items: AccountHeading[], label: string) => (
    <HeadingsList
      businessId={businessId}
      headings={items}
      label={label}
      readOnly={readOnly}
      onSaved={(saved) => setHeadings((current) => current?.map((item) => item.id === saved.id ? saved : item) ?? null)}
      onDenied={() => setDenied(true)}
    />
  );

  return (
    <div className="lh-page">
      <PageHeader title={copy.title} description={copy.description} />
      {readOnly ? <Notice tone="info">{access && !access.canEdit ? copy.readOnly.replace("{role}", humanLabel("role", access.role, locale)) : copy.accessError}</Notice> : null}
      {failed && headings === null ? <ErrorState title={copy.loadError} body={copy.networkError} retry={{ label: copy.retry, onClick: () => { setFailed(false); void load(); } }} /> : null}
      {!failed && headings === null ? <LoadingState label={copy.title} /> : null}
      {headings !== null ? (
        <>
          {readOnly ? null : !adding ? (
            <div><Button id="category-add" variant={all.length > 0 ? "primary" : "secondary"} onClick={() => setAdding(true)}>{copy.create}</Button></div>
          ) : hasWorkbook && spare === 0 ? (
            <Notice tone="warning" action={<Button onClick={close}>{copy.cancel}</Button>}>{copy.noSpare}</Notice>
          ) : (
            <form className={`lh-card ${s.stack} lh-measure`} ref={formRef} noValidate onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.preventDefault(); close(); } }} onSubmit={(event) => { event.preventDefault(); void add(); }}>
              <Field label={copy.nameLabel} hint={hasWorkbook ? `${copy.addHint} ${fill(spare === 1 ? copy.spare.one : copy.spare.other, { count: spare })}` : copy.addHint} error={error?.place === "name" ? error.message : null}>
                {(control) => <TextInput {...control} value={name} maxLength={100} autoFocus autoComplete="off" onChange={(event) => { setName(event.target.value); setError(null); }} />}
              </Field>
              {error?.place === "form" ? <Notice tone="error">{error.message}</Notice> : null}
              <div className="lh-actions">
                <Button variant="primary" type="submit" busy={busy} busyLabel={copy.creating}>{copy.create}</Button>
                <Button onClick={close} disabled={busy}>{copy.cancel}</Button>
              </div>
            </form>
          )}

          {all.length === 0 ? (
            <EmptyState title={copy.emptyTitle} body={standard.hint} action={readOnly ? undefined : (
              <>
                <UseStandardCategories businessId={businessId} locale={locale} onDone={() => void load()} />
                <ButtonLink href={hrefFor(`/business/${businessId}/settings/workbook`)}>{standard.workbookLink}</ButtonLink>
              </>
            )} />
          ) : (
            <section className={`lh-card ${s.titledFolds}`} aria-labelledby="categories-title">
              <h2 className={s.sectionTitle} id="categories-title">{copy.listTitle}</h2>
              {GROUPS.map((group) => {
                const items = all.filter((heading) => heading.group === group && inUse(heading));
                return items.length === 0 ? null : (
                  <details className="lh-disclosure" key={group} open={group === "expenses"}>
                    <summary>{headingCopy.groups[group]} ({items.length})</summary>
                    {list(items, headingCopy.groups[group])}
                  </details>
                );
              })}
              {notInUse.length > 0 ? (
                <details className="lh-disclosure">
                  <summary>{fill(copy.notInUse, { count: notInUse.length })}</summary>
                  <div className={s.disclosureBody}>
                    {hasWorkbook ? <p className={s.hint}>{copy.spareHint}</p> : null}
                    {list(notInUse, headingCopy.inactive)}
                  </div>
                </details>
              ) : null}
            </section>
          )}
          <OldInvoiceLabels businessId={businessId} canEdit={!readOnly} />
        </>
      ) : null}
    </div>
  );
}
