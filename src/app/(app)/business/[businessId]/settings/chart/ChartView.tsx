"use client";

import { useCallback, useEffect, useId, useState, type FormEvent } from "react";

import { messages } from "@/i18n/config";
import { accountName } from "@/ui/labels/account-name";
import { humanLabel } from "@/ui/labels/human-label";
import { Badge, Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select, TextInput, focusFirstInvalid, useToast } from "@/ui/primitives";
import { UseStandardCategories } from "@/ui/standard-categories/UseStandardCategories";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { InlineRename } from "../_lib/InlineRename";
import type { PageAccess } from "../_lib/page-access";
import s from "../_lib/settings.module.css";

type AccountType = "income" | "cost_of_sales" | "expense" | "asset" | "liability" | "equity";
type Category = { key: string; name: string; type: AccountType; isSystem: boolean; isActive: boolean; sortOrder: number };
type Heading = { id: string; displayName: string; isActive: boolean; blockedReason?: unknown };
type Copy = typeof messages.en.ledger;
type Result = { ok: true } | { ok: false; forbidden: boolean; text: string };

const TYPES: AccountType[] = ["income", "cost_of_sales", "expense", "asset", "liability", "equity"];

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);

function errorText(status: number, code: string | undefined, copy: Copy, conflict?: string): string {
  if (status === 401 || code === "IDENTITY_REQUIRED") return copy.errors.signedOut;
  switch (code) {
    case "INSUFFICIENT_CAPABILITY": return copy.errors.noPermission;
    case "ACCESS_DENIED":
    case "NOT_FOUND": return copy.errors.notFound;
    case "INACTIVE_BUSINESS": return copy.errors.inactive;
    case "INVALID_REQUEST": return copy.errors.invalid;
    case "CONFLICT": return conflict ?? copy.errors.conflict;
    default: return copy.errors.generic;
  }
}

function CategoryOptions({ categories, groups }: { categories: Category[]; groups: Copy["groups"] }) {
  return (
    <>
      {TYPES.map((type) => {
        const inType = categories.filter((category) => category.type === type);
        return inType.length === 0 ? null : <optgroup key={type} label={groups[type]}>{inType.map((category) => <option key={category.key} value={category.key}>{category.name}</option>)}</optgroup>;
      })}
    </>
  );
}

export default function ChartView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale, hrefFor } = useUrlLocale();
  const toast = useToast();
  const copy = messages[locale].ledger;
  const chart = copy.chart;
  const api = `/api/businesses/${businessId}`;
  const idBase = useId();

  const [accounts, setAccounts] = useState<Category[]>([]);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [headingMap, setHeadingMap] = useState<Record<string, string>>({});
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  // Per-control busy flags: "heading:<id>", "rename", "add". Only the control being saved is disabled.
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<Record<string, string>>({});
  const [headingErrors, setHeadingErrors] = useState<Record<string, string>>({});
  const [listError, setListError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ key: string; error: string | null } | null>(null);
  const [add, setAdd] = useState({ name: "", parentKey: "" });
  const [addErrors, setAddErrors] = useState<{ name?: string; parent?: string; request?: string }>({});

  const readOnly = forbidden || (access !== null && !access.canEdit);

  const fetchAccounts = useCallback(async () => {
    const response = await fetch(`${api}/ledger/accounts`);
    const payload = await response.json() as { accounts?: Category[]; headingMap?: Record<string, string>; error?: { code?: string } };
    if (!response.ok || !payload.accounts) throw new Error(errorText(response.status, payload.error?.code, copy));
    return { accounts: [...payload.accounts].sort((a, b) => a.sortOrder - b.sortOrder).map((account) => ({ ...account, name: accountName(account, locale) })), map: payload.headingMap ?? {} };
  }, [api, copy, locale]);

  const refreshAccounts = async () => {
    const loaded = await fetchAccounts();
    setAccounts(loaded.accounts);
    setHeadingMap(loaded.map);
  };

  const load = useCallback(async () => {
    setState("loading");
    try {
      const headingsResponse = await fetch(`${api}/headings`);
      const headingsPayload = await headingsResponse.json() as Heading[] & { error?: { code?: string } };
      if (!headingsResponse.ok || !Array.isArray(headingsPayload)) throw new Error(errorText(headingsResponse.status, headingsPayload.error?.code, copy));
      const usableHeadings = headingsPayload.filter((heading) => heading.isActive && !heading.blockedReason);
      const loaded = await fetchAccounts();
      // Ordered once, here: unconnected first, then connected, each in the server's order. A save never reorders.
      const unconnected = usableHeadings.filter((heading) => !loaded.map[heading.id]);
      const connected = usableHeadings.filter((heading) => Boolean(loaded.map[heading.id]));
      setHeadings([...unconnected, ...connected]);
      setAccounts(loaded.accounts);
      setHeadingMap(loaded.map);
      setLoadError(null);
      setState("ready");
    } catch (cause) {
      setLoadError(cause instanceof Error && cause.message ? cause.message : chart.loadError);
      setState("error");
    }
  }, [api, copy, fetchAccounts, chart.loadError]);

  useEffect(() => { void load(); }, [load]);

  const usable = accounts.filter((account) => account.isActive && !account.key.startsWith("bank:"));

  const send = async (name: string, path: string, method: "POST" | "PATCH" | "PUT", body: unknown): Promise<Result> => {
    setBusy((current) => ({ ...current, [name]: true }));
    try {
      const response = await fetch(`${api}/ledger/${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
        const denied = response.status === 403 || payload.error?.code === "INSUFFICIENT_CAPABILITY";
        return { ok: false, forbidden: denied, text: errorText(response.status, payload.error?.code, copy, chart.errors.nameTaken) };
      }
      return { ok: true };
    } catch {
      return { ok: false, forbidden: false, text: copy.errors.generic };
    } finally {
      setBusy((current) => ({ ...current, [name]: false }));
    }
  };

  const linkHeading = async (heading: Heading, accountKey: string) => {
    setHeadingErrors((current) => { const next = { ...current }; delete next[heading.id]; return next; });
    setPending((current) => ({ ...current, [heading.id]: accountKey }));
    const result = await send(`heading:${heading.id}`, `headings/${encodeURIComponent(heading.id)}`, "PUT", { accountKey: accountKey || null });
    setPending((current) => { const next = { ...current }; delete next[heading.id]; return next; });
    if (!result.ok) {
      if (result.forbidden) setForbidden(true);
      setHeadingErrors((current) => ({ ...current, [heading.id]: result.text }));
      return;
    }
    setHeadingMap((current) => {
      const next = { ...current };
      if (accountKey) next[heading.id] = accountKey; else delete next[heading.id];
      return next;
    });
    const category = accounts.find((account) => account.key === accountKey)?.name ?? "";
    toast.show({ message: fill(accountKey ? chart.headings.saved : chart.headings.cleared, { heading: heading.displayName, category }) });
  };

  const saveRename = async (account: Category, rawName: string) => {
    const name = rawName.trim();
    if (!name) { setRenaming({ key: account.key, error: chart.add.nameRequired }); return; }
    // Saved untouched, a standard category stays standard: its name in this language is never stored.
    if (name === account.name) { setRenaming(null); return; }
    setRenaming({ key: account.key, error: null });
    setListError(null);
    const result = await send("rename", `accounts/${encodeURIComponent(account.key)}`, "PATCH", { name });
    if (!result.ok) {
      if (result.forbidden) setForbidden(true);
      setRenaming({ key: account.key, error: result.text });
      return;
    }
    setRenaming(null);
    try {
      await refreshAccounts();
      toast.show({ message: fill(chart.list.renamed, { name }) });
    } catch {
      setListError(chart.loadError);
    }
  };

  const submitAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const name = add.name.trim();
    const errors: { name?: string; parent?: string } = {};
    if (!name) errors.name = chart.add.nameRequired;
    if (!add.parentKey) errors.parent = chart.add.parentRequired;
    setAddErrors(errors);
    if (errors.name || errors.parent) { requestAnimationFrame(() => focusFirstInvalid(form)); return; }
    const result = await send("add", "accounts", "POST", { name, parentKey: add.parentKey });
    if (!result.ok) {
      if (result.forbidden) setForbidden(true);
      setAddErrors({ request: result.text });
      return;
    }
    setAdd({ ...add, name: "" });
    try {
      await refreshAccounts();
      toast.show({ message: fill(chart.add.added, { name }) });
    } catch {
      setAddErrors({ request: chart.loadError });
    }
  };

  const unconnectedCount = headings.filter((heading) => !headingMap[heading.id]).length;
  const categoryName = (key: string | undefined) => accounts.find((account) => account.key === key)?.name ?? "";
  const roleLabel = access ? humanLabel("role", access.role, locale) : "";

  return (
    <div className={s.page}>
      <PageHeader title={chart.title} description={chart.description} />

      {state === "loading" ? <LoadingState label={chart.loading} /> : null}
      {state === "error" ? <ErrorState title={chart.loadError} body={loadError ?? chart.loadError} retry={{ label: chart.retry, onClick: () => void load() }} /> : null}

      {state === "ready" ? (
        <>
          {readOnly ? <Notice tone="info">{access && !access.canEdit ? fill(chart.readOnly, { role: roleLabel }) : copy.errors.noPermission}</Notice> : null}

          {!readOnly ? (
            <section className="lh-card" aria-label={chart.add.title}>
              <details className="lh-disclosure">
                <summary>{chart.add.title}</summary>
                <div className={s.disclosureBody}>
                  <p className={s.hint}>{chart.add.description}</p>
                  <form className={s.stack} onSubmit={(event) => void submitAdd(event)} noValidate>
                    <div className={s.grid2}>
                      <Field label={chart.add.name} error={addErrors.name}>
                        {(control) => <TextInput {...control} value={add.name} maxLength={100} autoComplete="off" onChange={(event) => setAdd({ ...add, name: event.target.value })} />}
                      </Field>
                      <Field label={chart.add.parent} error={addErrors.parent}>
                        {(control) => (
                          <Select {...control} value={add.parentKey} onChange={(event) => setAdd({ ...add, parentKey: event.target.value })}>
                            <option value="">{copy.books.common.choose}</option>
                            <CategoryOptions categories={usable} groups={copy.groups} />
                          </Select>
                        )}
                      </Field>
                    </div>
                    <div className={s.errorSlot}>
                      {addErrors.request ? <Notice tone="error">{addErrors.request}</Notice> : null}
                      <div className="lh-actions">
                        <Button variant="primary" type="submit" busy={busy.add === true} busyLabel={chart.add.saving}>{chart.add.submit}</Button>
                      </div>
                    </div>
                  </form>
                </div>
              </details>
            </section>
          ) : null}

          <section className="lh-card" aria-labelledby="chart-headings-title">
            <div className={s.section}>
              <h2 id="chart-headings-title">{chart.headings.title}</h2>
              <p className={s.hint}>{chart.headings.description}</p>
              {headings.length === 0 ? (
                <EmptyState
                  title={chart.headings.emptyTitle}
                  body={messages[locale].standardCategories.hint}
                  action={readOnly ? undefined : <div className="lh-actions"><UseStandardCategories businessId={businessId} locale={locale} onDone={() => void load()} /><ButtonLink href={hrefFor(`/business/${businessId}/settings/workbook`)}>{chart.headings.emptyLink}</ButtonLink></div>}
                />
              ) : (
                <>
                  <p className={s.line}>{unconnectedCount > 0 ? fill(chart.headings.summary, { count: unconnectedCount, total: headings.length }) : chart.headings.allConnected}</p>
                  <ul className={s.rows}>
                    {headings.map((heading) => {
                      const connectedKey = headingMap[heading.id];
                      if (readOnly) {
                        return (
                          <li className={s.row} key={heading.id}>
                            <div className={s.rowMain}>
                              <p className={s.rowTitle}>{heading.displayName}</p>
                              {connectedKey ? <p className={s.rowMeta}>{categoryName(connectedKey)}</p> : <Badge tone="warning">{chart.headings.notLinked}</Badge>}
                            </div>
                          </li>
                        );
                      }
                      return (
                        <li className={s.row} key={heading.id}>
                          <div className={s.stack}>
                            <Field label={heading.displayName} error={headingErrors[heading.id]}>
                              {(control) => (
                                <Select {...control} value={pending[heading.id] ?? connectedKey ?? ""} disabled={busy[`heading:${heading.id}`] === true} aria-busy={busy[`heading:${heading.id}`] === true ? true : undefined} onChange={(event) => void linkHeading(heading, event.target.value)}>
                                  <option value="">{chart.headings.none}</option>
                                  <CategoryOptions categories={usable} groups={copy.groups} />
                                </Select>
                              )}
                            </Field>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          </section>

          <section className="lh-card" aria-labelledby="chart-list-title">
            <div className={s.section}>
              <h2 id="chart-list-title">{chart.list.title}</h2>
              {listError ? <Notice tone="error">{listError}</Notice> : null}
              <div>
                {TYPES.map((type) => {
                  const inType = accounts.filter((account) => account.type === type && !account.key.startsWith("bank:"));
                  if (inType.length === 0) return null;
                  return (
                    <details className="lh-disclosure" key={type}>
                      <summary>{fill(chart.list.groupCount, { group: copy.groups[type], count: inType.length })}</summary>
                      <ul className={s.rows}>
                        {inType.map((account) => {
                          const triggerId = `${idBase}-rename-${account.key}`;
                          return (
                            <li className={s.row} key={account.key}>
                              {!readOnly && account.isActive && renaming?.key === account.key ? (
                                <InlineRename
                                  label={fill(chart.list.renameLabel, { name: account.name })}
                                  initial={account.name}
                                  maxLength={100}
                                  busy={busy.rename === true}
                                  error={renaming.error}
                                  saveLabel={chart.list.save}
                                  cancelLabel={chart.list.cancel}
                                  triggerId={triggerId}
                                  onSave={(name) => void saveRename(account, name)}
                                  onCancel={() => setRenaming(null)}
                                />
                              ) : (
                                <>
                                  <div className={s.rowMain}>
                                    <p className={s.rowTitle}>{account.name}</p>
                                    <p className={s.rowMeta}>{account.isSystem ? chart.list.standard : chart.list.own}{account.isActive ? "" : ` · ${chart.list.inactive}`}</p>
                                  </div>
                                  {!readOnly && account.isActive ? (
                                    <div className="lh-row-actions">
                                      <Button id={triggerId} aria-label={fill(chart.list.renameFor, { name: account.name })} onClick={() => { setListError(null); setRenaming({ key: account.key, error: null }); }}>{chart.list.rename}</Button>
                                    </div>
                                  ) : null}
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  );
                })}
              </div>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
