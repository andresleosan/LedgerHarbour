"use client";

import Link from "next/link";
import { use, useEffect, useState, type FormEvent } from "react";

import { messages } from "@/i18n/config";
import { useUrlLocale } from "@/ui/useUrlLocale";

type AccountType = "income" | "cost_of_sales" | "expense" | "asset" | "liability" | "equity";
type Category = { key: string; name: string; type: AccountType; isSystem: boolean; isActive: boolean; sortOrder: number };
type Heading = { id: string; displayName: string; isActive: boolean; blockedReason?: unknown };
type Message = { kind: "ok" | "error"; text: string } | null;
type Copy = typeof messages.en.ledger;

const TYPES: AccountType[] = ["income", "cost_of_sales", "expense", "asset", "liability", "equity"];

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? values[key] : match);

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

function MessageLine({ message }: { message: Message }) {
  return (
    <>
      <p className="page-feedback" role="status" aria-live="polite">{message?.kind === "ok" ? message.text : ""}</p>
      {message?.kind === "error" && <p className="page-error" role="alert">{message.text}</p>}
    </>
  );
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

export default function ChartSettingsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].ledger;
  const chart = copy.chart;
  const api = `/api/businesses/${businessId}`;

  const [accounts, setAccounts] = useState<Category[]>([]);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [headingMap, setHeadingMap] = useState<Record<string, string>>({});
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [headingMessage, setHeadingMessage] = useState<Message>(null);
  const [listMessage, setListMessage] = useState<Message>(null);
  const [renaming, setRenaming] = useState<{ key: string; name: string } | null>(null);
  const [add, setAdd] = useState({ name: "", parentKey: "" });
  const [addMessage, setAddMessage] = useState<Message>(null);

  const loadAccounts = async () => {
    const response = await fetch(`${api}/ledger/accounts`);
    const payload = await response.json() as { accounts?: Category[]; headingMap?: Record<string, string>; error?: { code?: string } };
    if (!response.ok || !payload.accounts) throw new Error(errorText(response.status, payload.error?.code, copy));
    setAccounts([...payload.accounts].sort((a, b) => a.sortOrder - b.sortOrder));
    setHeadingMap(payload.headingMap ?? {});
  };

  useEffect(() => {
    void (async () => {
      try {
        const headingsResponse = await fetch(`${api}/headings`);
        const headingsPayload = await headingsResponse.json() as Heading[] & { error?: { code?: string } };
        if (!headingsResponse.ok || !Array.isArray(headingsPayload)) throw new Error(errorText(headingsResponse.status, headingsPayload.error?.code, copy));
        setHeadings(headingsPayload.filter((heading) => heading.isActive && !heading.blockedReason));
        await loadAccounts();
        setState("ready");
      } catch (cause) {
        setLoadError(cause instanceof Error && cause.message ? cause.message : chart.loadError);
        setState("error");
      }
    })();
  }, [businessId]);

  const usable = accounts.filter((account) => account.isActive && !account.key.startsWith("bank:"));

  const send = async (name: string, path: string, method: "POST" | "PATCH" | "PUT", body: unknown, setMessage: (message: Message) => void): Promise<boolean> => {
    setBusy(name);
    setMessage(null);
    try {
      const response = await fetch(`${api}/ledger/${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
        setMessage({ kind: "error", text: errorText(response.status, payload.error?.code, copy, chart.errors.nameTaken) });
        return false;
      }
      return true;
    } catch {
      setMessage({ kind: "error", text: copy.errors.generic });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const linkHeading = async (heading: Heading, accountKey: string) => {
    if (await send(`heading:${heading.id}`, `headings/${encodeURIComponent(heading.id)}`, "PUT", { accountKey: accountKey || null }, setHeadingMessage)) {
      setHeadingMap((current) => {
        const next = { ...current };
        if (accountKey) next[heading.id] = accountKey; else delete next[heading.id];
        return next;
      });
      setHeadingMessage({ kind: "ok", text: fill(accountKey ? chart.headings.saved : chart.headings.cleared, { heading: heading.displayName }) });
    }
  };

  const saveRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!renaming) return;
    const name = renaming.name.trim();
    if (!name) { setListMessage({ kind: "error", text: chart.add.nameRequired }); return; }
    if (await send("rename", `accounts/${encodeURIComponent(renaming.key)}`, "PATCH", { name }, setListMessage)) {
      setRenaming(null);
      try { await loadAccounts(); setListMessage({ kind: "ok", text: fill(chart.list.renamed, { name }) }); } catch { setListMessage({ kind: "error", text: chart.loadError }); }
    }
  };

  const submitAdd = async (event: FormEvent) => {
    event.preventDefault();
    const name = add.name.trim();
    if (!name) { setAddMessage({ kind: "error", text: chart.add.nameRequired }); return; }
    if (!add.parentKey) { setAddMessage({ kind: "error", text: copy.books.common.choose }); return; }
    if (await send("add", "accounts", "POST", { name, parentKey: add.parentKey }, setAddMessage)) {
      setAdd({ ...add, name: "" });
      try { await loadAccounts(); setAddMessage({ kind: "ok", text: fill(chart.add.added, { name }) }); } catch { setAddMessage({ kind: "error", text: chart.loadError }); }
    }
  };

  const working = busy !== null;

  return (
    <main className="operational-page settings-page">
      <div className="page-shell settings-shell money-shell">
        <Link className="page-back" href={hrefFor(`/business/${businessId}/ledger`)}>{chart.brand} / {chart.back}</Link>

        <section className="page-card" aria-labelledby="chart-title">
          <p className="page-eyebrow">{chart.eyebrow}</p>
          <h1 className="page-title" id="chart-title">{chart.title}</h1>
          <p className="page-description">{chart.description}</p>
          <p className="page-feedback" role="status" aria-live="polite">{state === "loading" ? chart.loading : ""}</p>
          {state === "error" && <p className="page-error" role="alert">{loadError}</p>}
        </section>

        {state === "ready" && (
          <>
            <section className="page-card" aria-labelledby="headings-title">
              <h2 id="headings-title">{chart.headings.title}</h2>
              <p className="money-hint">{chart.headings.description}</p>
              <MessageLine message={headingMessage} />
              {headings.length === 0 ? <p className="page-empty">{chart.headings.empty}</p> : (
                <div className="settings-items" role="list" aria-label={chart.headings.title}>
                  {headings.map((heading) => {
                    const linked = Boolean(headingMap[heading.id]);
                    const selectId = `heading-${heading.id}`;
                    return (
                      <article className="settings-item" role="listitem" key={heading.id}>
                        <div>
                          <strong>{heading.displayName}</strong>
                          <small>{linked ? chart.headings.linked : chart.headings.notLinked}</small>
                        </div>
                        <div className="money-field">
                          <label className="sr-only" htmlFor={selectId}>{fill(chart.headings.label, { heading: heading.displayName })}</label>
                          <select className="page-input" id={selectId} value={headingMap[heading.id] ?? ""} disabled={working} onChange={(event) => void linkHeading(heading, event.target.value)}>
                            <option value="">{chart.headings.none}</option>
                            <CategoryOptions categories={usable} groups={copy.groups} />
                          </select>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="page-card" aria-labelledby="list-title">
              <h2 id="list-title">{chart.list.title}</h2>
              <MessageLine message={listMessage} />
              {TYPES.map((type) => {
                const inType = accounts.filter((account) => account.type === type && !account.key.startsWith("bank:"));
                if (inType.length === 0) return null;
                return (
                  <div key={type}>
                    <h3 id={`type-${type}`}>{copy.groups[type]}</h3>
                    <div className="settings-items" role="list" aria-labelledby={`type-${type}`}>
                      {inType.map((account) => (
                        <article className="settings-item" role="listitem" key={account.key}>
                          {renaming?.key === account.key ? (
                            <form className="workbook-rename" onSubmit={(event) => void saveRename(event)} onKeyDown={(event) => { if (event.key === "Escape") setRenaming(null); }}>
                              <label className="sr-only" htmlFor="rename-input">{fill(chart.list.renameLabel, { name: account.name })}</label>
                              <input className="page-input" id="rename-input" value={renaming.name} maxLength={100} autoFocus onChange={(event) => setRenaming({ key: account.key, name: event.target.value })} disabled={working} />
                              <div className="page-actions">
                                <button className="primary-button" type="submit" disabled={working}>{chart.list.save}</button>
                                <button className="tertiary-button" type="button" onClick={() => setRenaming(null)} disabled={working}>{chart.list.cancel}</button>
                              </div>
                            </form>
                          ) : (
                            <>
                              <div>
                                <strong>{account.name}</strong>
                                <small>{account.isSystem ? chart.list.standard : chart.list.own}{account.isActive ? "" : ` · ${chart.list.inactive}`}</small>
                              </div>
                              {account.isActive && <button className="tertiary-button" type="button" disabled={working} aria-label={`${chart.list.rename}: ${account.name}`} onClick={() => { setListMessage(null); setRenaming({ key: account.key, name: account.name }); }}>{chart.list.rename}</button>}
                            </>
                          )}
                        </article>
                      ))}
                    </div>
                  </div>
                );
              })}
            </section>

            <section className="page-card" aria-labelledby="add-title">
              <h2 id="add-title">{chart.add.title}</h2>
              <p className="money-hint">{chart.add.description}</p>
              <form className="money-form" onSubmit={(event) => void submitAdd(event)} noValidate>
                <div className="money-field">
                  <label htmlFor="add-name">{chart.add.name}</label>
                  <input className="page-input" id="add-name" value={add.name} maxLength={100} onChange={(event) => setAdd({ ...add, name: event.target.value })} disabled={working} />
                </div>
                <div className="money-field">
                  <label htmlFor="add-parent">{chart.add.parent}</label>
                  <select className="page-input" id="add-parent" value={add.parentKey} onChange={(event) => setAdd({ ...add, parentKey: event.target.value })} disabled={working}>
                    <option value="">{copy.books.common.choose}</option>
                    <CategoryOptions categories={usable} groups={copy.groups} />
                  </select>
                </div>
                <div className="page-actions"><button className="primary-button" type="submit" disabled={working}>{busy === "add" ? chart.add.saving : chart.add.submit}</button></div>
                <MessageLine message={addMessage} />
              </form>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
