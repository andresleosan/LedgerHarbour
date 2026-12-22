"use client";

import { createContext, use, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { messages } from "@/i18n/config";
import { ExplainLink } from "@/modules/experience/ui/ExplainLink";
import { parsePounds } from "@/modules/accounting/money";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import type { AssetRegisterRow } from "@/modules/yearend/assets";
import type { Apportionment, CoverageSuggestion } from "@/modules/yearend/prepayments";
import type { StockPosition } from "@/modules/yearend/stock";
import type { TaxBridge } from "@/modules/yearend/tax-bridge";
import type { YearEndUnpaid } from "@/modules/yearend/unpaid";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import { formatDate, formatDateRange, formatMoney } from "@/ui/format";
import {
  AmountInput, Badge, Button, ButtonLink, Chips, ConfirmDialog, DataTable, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader,
  FormStep, FormSteps, Select, Textarea, TextInput, focusFirstInvalid, useConfirm, useFormSteps, useToast, withFields,
} from "@/ui/primitives";
import { labelFrom } from "@/ui/labels/human-label";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { CHECK_FIX, checkFixLabel, checkName, checkTodo } from "./checks";
import styles from "./year-end.module.css";

type Overview = {
  year: { id: string; startDate: string; endDate: string };
  checks: Array<{ key: string; status: "done" | "open" | "not_applicable"; detail: string; es: string }>;
  unpaid: YearEndUnpaid;
  stock: StockPosition;
  taxBridge: TaxBridge;
  assets: AssetRegisterRow[];
  apportionments: { proposals: Apportionment[]; suggestions: CoverageSuggestion[] };
  snapshot: { sha256: string; valid: boolean; invalidatedAt: string | null; approvedAt: string } | null;
};

type MoneyAccount = { id: string; name: string };
type Problem = { section: string; text: string };
type ActResult = { ok: boolean; json: unknown; text: string | null };
type ActOptions = { success?: string | ((json: unknown) => string) | null; after?: () => Promise<string | null> };

const SECTIONS = ["checks", "unpaid", "stock", "assets", "prepayments", "bridge", "opening", "approve"] as const;
const EMPTY_ASSET = { description: "", acquiredOn: "", cost: "", rate: "", isCar: false, privateUse: "" };
const EMPTY_SALE = { assetId: "", date: "", proceeds: "" };
const EMPTY_OPENING = { banks: {} as Record<string, string>, ref: "", date: "", amount: "", stock: "" };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/** Pounds as pence, or null when the text is empty or not an amount. A trailing point (typed, not finished) is ignored. */
function penceOf(text: string): number | null {
  try { return parsePounds(text.trim().replace(/\.$/, "")); } catch { return null; }
}

/** A percentage typed with a point or a comma: null when empty, NaN when it is not a number from 0 to 100. */
function percentOf(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed.replace(",", "."));
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : Number.NaN;
}

/** Moves to a section of this page: scrolls it into view, opens its disclosure if it has one, and puts focus on its heading. */
function goTo(id: string): void {
  const section = document.getElementById(id);
  if (!section) return;
  section.querySelector("details")?.setAttribute("open", "");
  section.scrollIntoView({ block: "start" });
  section.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
}

const GoTo = createContext<(id: string) => void>(goTo);

function JumpLink({ id, children, variant = "quiet", current }: { id: string; children: ReactNode; variant?: "quiet" | "secondary"; current?: boolean }) {
  const go = useContext(GoTo);
  return <a className={`lh-button lh-button-${variant} ${current ? styles.current : ""}`} href={`#${id}`} aria-current={current || undefined} onClick={(event) => { event.preventDefault(); go(id); }}>{children}</a>;
}

export default function YearEndPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].yearend;
  const api = `/api/businesses/${businessId}`;
  const toast = useToast();
  const confirm = useConfirm();

  const [years, setYears] = useState<FinancialYear[]>([]);
  const [yearId, setYearId] = useState("");
  const [data, setData] = useState<Overview | null>(null);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [view, setView] = useState<"loading" | "ready" | "forbidden" | "failed">("loading");
  const [yearLoading, setYearLoading] = useState(false);
  const [yearError, setYearError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [asset, setAsset] = useState(EMPTY_ASSET);
  const [sale, setSale] = useState(EMPTY_SALE);
  const [coverage, setCoverage] = useState<Record<string, { from: string; months: string }>>({});
  const [stockText, setStockText] = useState("");
  const [opening, setOpening] = useState(EMPTY_OPENING);
  const [savedOpening, setSavedOpening] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [approveOpen, setApproveOpen] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);
  const latest = useRef(0);
  // On the phone one section fills the screen and the menu on top changes it; on a wide screen they are all in the page.
  const [shownSection, setShownSection] = useState<string>(SECTIONS[0]);
  const showSection = (id: string) => { flushSync(() => setShownSection(id)); goTo(id); };
  const away = (id: string) => (shownSection === id ? "" : styles.away);

  const explain = (figureKey: string) => <ExplainLink businessId={businessId} figureKey={figureKey} locale={locale} />;
  const clear = (key: string) => setErrors((current) => { if (!(key in current)) return current; const next = { ...current }; delete next[key]; return next; });

  const assetErrors = () => {
    const found: Record<string, string> = {};
    if (!asset.description.trim()) found["asset.description"] = copy.fields.description;
    if (!asset.acquiredOn) found["asset.date"] = copy.fields.date;
    if (penceOf(asset.cost) === null) found["asset.cost"] = copy.fields.amountRequired;
    if (Number.isNaN(percentOf(asset.rate))) found["asset.rate"] = copy.fields.percent;
    if (Number.isNaN(percentOf(asset.privateUse))) found["asset.private"] = copy.fields.percent;
    return found;
  };
  const supplierFilled = Boolean(opening.ref.trim() || opening.date || opening.amount.trim());
  const openingErrors = () => {
    const found: Record<string, string> = {};
    if (supplierFilled) {
      if (!opening.ref.trim()) found["opening.ref"] = copy.fields.supplierAll;
      if (!opening.date) found["opening.date"] = copy.fields.supplierAll;
      if (penceOf(opening.amount) === null) found["opening.amount"] = copy.fields.supplierAll;
    }
    return found;
  };
  const assetForm = useRef<HTMLFormElement>(null);
  const openingForm = useRef<HTMLFormElement>(null);
  const assetFlow = useFormSteps({
    steps: withFields(copy.assets.steps, ["asset.description"], ["asset.date", "asset.cost"], ["asset.rate", "asset.private"]),
    formRef: assetForm, errors, validate: assetErrors, onErrors: setErrors, resetKey: `${yearId}:${data?.assets.length}`,
  });
  // Without an account there is no balance to ask for.
  const firstStep = accounts.length > 0 ? 0 : -1;
  const openingFlow = useFormSteps({
    steps: withFields(copy.opening.steps, [], [], ["opening.ref", "opening.date"], ["opening.amount"]).slice(-firstStep),
    formRef: openingForm, errors, validate: openingErrors, onErrors: setErrors, resetKey: yearId,
  });

  const resetForms = () => {
    setProblem(null); setErrors({}); setNotes({}); setReason(""); setAsset(EMPTY_ASSET); setSale(EMPTY_SALE); setCoverage({});
    setStockText(""); setOpening(EMPTY_OPENING); setSavedOpening(null); setAnswers({});
  };

  const errorText = (payload: unknown): string => {
    const error = (payload as { error?: { code?: string; open?: Array<{ key: string }> } } | null)?.error;
    const base = labelFrom(copy.errors as Record<string, string>, error?.code ?? "", copy.errors.default);
    if (error?.code === "CHECKS_OPEN" && Array.isArray(error.open) && error.open.length > 0) return `${base} ${error.open.map((item) => checkName(item.key, locale)).join(", ")}`;
    return base;
  };

  /** One year's overview and its accounts. Only the newest request may write its answer. */
  const loadYear = useCallback(async (id: string): Promise<boolean> => {
    const ticket = ++latest.current;
    const [overview, moneyAccounts] = await Promise.all([
      fetch(`${api}/year-end/${encodeURIComponent(id)}`),
      fetch(`${api}/money-accounts?yearId=${encodeURIComponent(id)}`),
    ]);
    if (ticket !== latest.current) return false;
    if (overview.status === 403 || overview.status === 404) { setView("forbidden"); return false; }
    if (!overview.ok) {
      // One year that cannot be shown (for example its official rates are missing) must not take the year picker away.
      setYearError(errorText(await overview.json().catch(() => null)));
      setData(null);
      setAccounts([]);
      setView("ready");
      return false;
    }
    const loaded = await overview.json() as Overview;
    const loadedAccounts = moneyAccounts.ok ? await moneyAccounts.json() as MoneyAccount[] : [];
    if (ticket !== latest.current) return false;
    setData(loaded);
    setAccounts(loadedAccounts);
    setYearError(null);
    setView("ready");
    return true;
  }, [api]);

  const init = useCallback(async () => {
    setView("loading");
    try {
      const response = await fetch(`${api}/financial-years`);
      if (response.status === 403 || response.status === 404) { setView("forbidden"); return; }
      if (!response.ok) { setView("failed"); return; }
      const list = (await response.json() as FinancialYear[]).sort((a, b) => b.startDate.localeCompare(a.startDate));
      setYears(list);
      if (!list[0]) { setData(null); setView("ready"); return; }
      setYearId(list[0].id);
      await loadYear(list[0].id);
    } catch { setView("failed"); }
  }, [api, loadYear]);

  useEffect(() => { void init(); }, [init]);

  const changeYear = async (id: string) => {
    setYearId(id);
    setYearError(null);
    resetForms();
    setYearLoading(true);
    try { await loadYear(id); } catch { setView("failed"); } finally { setYearLoading(false); }
  };

  const act = async (section: string, body: Record<string, unknown>, options: ActOptions = {}): Promise<ActResult> => {
    if (busyRef.current) return { ok: false, json: null, text: null };
    busyRef.current = String(body.action);
    setBusy(busyRef.current);
    setProblem(null);
    try {
      const response = await fetch(`${api}/year-end/${encodeURIComponent(yearId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        const text = errorText(json);
        setProblem({ section, text });
        return { ok: false, json, text };
      }
      const afterError = options.after ? await options.after() : null;
      await loadYear(yearId);
      if (afterError) { setProblem({ section, text: afterError }); return { ok: false, json, text: afterError }; }
      const success = options.success === undefined ? (copy.done as Record<string, string>)[String(body.action)] : options.success;
      if (success !== null) toast.show({ message: typeof success === "function" ? success(json) : success });
      return { ok: true, json, text: null };
    } catch {
      setProblem({ section, text: copy.errors.default });
      return { ok: false, json: null, text: copy.errors.default };
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  // A refusal is shown above the button that failed, and brought into view.
  useEffect(() => {
    if (problem) document.getElementById(`problem-${problem.section}`)?.scrollIntoView({ block: "nearest" });
  }, [problem]);

  const invalid = (event: FormEvent<HTMLFormElement>, found: Record<string, string>): boolean => {
    setErrors(found);
    if (Object.keys(found).length === 0) return false;
    const form = event.currentTarget;
    window.requestAnimationFrame(() => focusFirstInvalid(form));
    return true;
  };

  const problemFor = (section: string) => (problem?.section === section ? <div id={`problem-${section}`}><Notice tone="error">{problem.text}</Notice></div> : null);

  const pageHeader = <PageHeader title={copy.title} description={copy.intro} />;
  if (view === "loading") return <div className={styles.page}>{pageHeader}<LoadingState label={copy.loading} /></div>;
  if (view === "forbidden") {
    return <div className={styles.page}>{pageHeader}<EmptyState title={copy.forbiddenTitle} body={copy.forbidden} action={<ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}`)}>{copy.backHome}</ButtonLink>} /></div>;
  }
  if (view === "failed") {
    return <div className={styles.page}>{pageHeader}<ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: copy.retry, onClick: () => void init() }} /></div>;
  }
  if (years.length === 0) {
    return (
      <div className={styles.page}>
        {pageHeader}
        <EmptyState title={copy.noYearTitle} body={copy.noYearBody} action={<ButtonLink variant="primary" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{copy.noYearLink}</ButtonLink>} />
      </div>
    );
  }

  const picker = (
    <div className={styles.picker}>
      <Field label={copy.year}>
        {(control) => (
          <Select {...control} value={yearId} onChange={(event) => void changeYear(event.target.value)}>
            {years.map((year) => <option key={year.id} value={year.id}>{formatDateRange(year.startDate, year.endDate, locale)}</option>)}
          </Select>
        )}
      </Field>
    </div>
  );
  if (!data) {
    return (
      <div className={styles.page}>
        {pageHeader}
        <div className={`lh-card ${styles.card}`}>{picker}</div>
        {yearError
          ? <ErrorState title={copy.loadErrorTitle} body={yearError} retry={{ label: copy.retry, onClick: () => void changeYear(yearId) }} />
          : <LoadingState label={copy.loading} />}
      </div>
    );
  }

  const openChecks = data.checks.filter((check) => check.status === "open");
  const nextSection = SECTIONS[SECTIONS.findIndex((id) => id === shownSection) + 1];
  const approved = data.snapshot !== null && data.snapshot.valid;
  const bridge = data.taxBridge;
  const range = formatDateRange(data.year.startDate, data.year.endDate, locale);
  const section = (id: (typeof SECTIONS)[number], title: string, why: string | null, children: ReactNode) => (
    <section className={`lh-card ${styles.card} ${away(id)}`} id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} tabIndex={-1}>{title}</h2>
      {why ? <p className={styles.detail}>{why}</p> : null}
      <fieldset className={styles.plainFieldset} disabled={approved}>{children}</fieldset>
    </section>
  );

  const confirmUnpaid = () => act("unpaid", { action: "confirm_unpaid" }, {
    success: copy.done.confirm_unpaid,
    // The same confirmation also closes the customers check, which has its own route (N2).
    after: async () => {
      const response = await fetch(`${api}/sales/unpaid-confirmation`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from: data.year.startDate, to: data.year.endDate }) });
      return response.ok ? null : copy.errors.customersNotConfirmed;
    },
  });

  const saveStock = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const pence = penceOf(stockText);
    if (invalid(event, pence === null ? { stock: copy.fields.amountRequired } : {})) return;
    void act("stock", { action: "stock", closingPence: pence });
  };

  const addAsset = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cost = penceOf(asset.cost);
    const rate = percentOf(asset.rate);
    const privateUse = percentOf(asset.privateUse);
    if (invalid(event, assetErrors())) return;
    void act("assets", { action: "create_asset", asset: { description: asset.description, acquiredOn: asset.acquiredOn, costPence: cost, depreciationRatePercent: rate, privateUsePercent: privateUse ?? 0, isCar: asset.isCar } })
      .then((result) => { if (result.ok) setAsset(EMPTY_ASSET); });
  };

  const sellAsset = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const proceeds = penceOf(sale.proceeds);
    if (!sale.assetId) found["sale.asset"] = copy.fields.asset;
    if (!sale.date) found["sale.date"] = copy.fields.date;
    if (proceeds === null) found["sale.proceeds"] = copy.fields.amountRequired;
    if (invalid(event, found)) return;
    void act("assets", { action: "dispose_asset", assetId: sale.assetId, date: sale.date, proceedsPence: proceeds })
      .then((result) => { if (result.ok) setSale(EMPTY_SALE); });
  };

  const saveCoverage = (event: FormEvent<HTMLFormElement>, suggestion: CoverageSuggestion, key: string, value: { from: string; months: string }) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const months = Number(value.months.trim());
    if (!value.from) found[`cov:${key}:from`] = copy.fields.date;
    if (!Number.isInteger(months) || months < 1) found[`cov:${key}:months`] = copy.fields.months;
    if (invalid(event, found)) return;
    void act("prepayments", { action: "coverage", input: { sourceId: suggestion.sourceId, account: suggestion.account, coverFrom: value.from, coverMonths: months } });
  };

  const saveOpening = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const bank = accounts.flatMap((account) => { const pence = penceOf(opening.banks[account.id] ?? ""); return pence === null ? [] : [{ accountId: account.id, pence }]; });
    const amount = penceOf(opening.amount);
    if (invalid(event, openingErrors())) return;
    const input = { bank, stockPence: penceOf(opening.stock) ?? 0, unpaidSuppliers: supplierFilled && amount !== null ? [{ reference: opening.ref.trim(), date: opening.date, pence: amount }] : [] };
    setSavedOpening(null);
    void act("opening", { action: "opening_position", input }, { success: copy.done.opening_position }).then((result) => {
      if (result.ok) setSavedOpening(fill(copy.opening.saved, { amount: formatMoney((result.json as { capitalPence: number }).capitalPence) }));
    });
  };

  const approve = async () => {
    setApproveError(null);
    const result = await act("approve", { action: "approve", notes });
    if (result.ok) setApproveOpen(false);
    else if (result.text) setApproveError(result.text);
  };

  const reopen = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (invalid(event, reason.trim() ? {} : { reason: copy.fields.reason })) return;
    const yes = await confirm({ title: fill(copy.approve.reopenConfirmTitle, { range }), body: copy.approve.reopenWhy, confirmLabel: copy.approve.reopen, cancelLabel: copy.approve.keepLocked, tone: "danger" });
    if (!yes) return;
    const result = await act("approve", { action: "reopen", reason: reason.trim() });
    if (result.ok) setReason("");
  };

  const checkBadge = (status: Overview["checks"][number]["status"]) => (
    <Badge tone={status === "open" ? "warning" : status === "done" ? "positive" : "neutral"}>{status === "open" ? copy.checks.open : copy.checks[status]}</Badge>
  );

  const unpaidTable = (key: "owed" | "owedToYou", side: YearEndUnpaid["creditors"]) => (
    <div className={styles.stack} key={key}>
      <h3>{copy.unpaid[key]}</h3>
      <DataTable
        caption={copy.unpaid[key]}
        captionHidden
        rows={side.items}
        rowKey={(item) => `${item.source}:${item.id}`}
        empty={<p>{copy.unpaid.none}</p>}
        columns={[
          { key: "who", header: copy.unpaid.who, primary: true, cell: (item) => item.contactName || copy.unpaid.noName },
          { key: "reference", header: copy.unpaid.reference, cell: (item) => item.reference ?? "" },
          { key: "date", header: copy.unpaid.date, cell: (item) => formatDate(item.date, locale) },
          { key: "amount", header: copy.unpaid.amount, align: "end", cell: (item) => formatMoney(item.owedPence) },
        ]}
      />
      <p>{fill(copy.unpaid.total, { amount: formatMoney(side.totalPence) })} {explain(key === "owed" ? "yearend.unpaid_owed" : "yearend.unpaid_owed_to_you")}</p>
      {!side.ties ? <Notice tone="warning">{fill(copy.unpaid.mismatch, { listed: formatMoney(side.totalPence), books: formatMoney(side.ledgerPence) })}</Notice> : null}
    </div>
  );

  type BridgeRow = { key: string; label: string; more: ReactNode; value: string; total?: boolean };
  const negative = (value: number) => formatMoney(value === 0 ? 0 : -value);
  const bridgeRows: BridgeRow[] = [
    { key: "profit", label: copy.bridge.profit, more: explain("yearend.profit"), value: formatMoney(bridge.accountingProfitPence) },
    ...bridge.addBacks.map((line) => ({
      key: `addback:${line.label}`,
      label: `${copy.bridge.addBack}: ${line.label}`,
      more: <>{line.guidanceUrl ? <ButtonLink variant="quiet" external href={line.guidanceUrl}>{copy.bridge.guidance}</ButtonLink> : null} {explain("yearend.add_back")}</>,
      value: formatMoney(line.pence),
    })),
    { key: "allowances", label: copy.bridge.allowances, more: explain("yearend.allowances"), value: negative(bridge.capitalAllowancesPence) },
    { key: "losses", label: copy.bridge.losses, more: explain("yearend.losses"), value: negative(bridge.lossesBroughtForwardPence) },
    { key: "taxable", label: copy.bridge.taxable, more: explain("yearend.taxable"), value: formatMoney(bridge.taxableProfitPence), total: true },
  ];
  const strong = (row: BridgeRow, content: ReactNode) => (row.total ? <strong>{content}</strong> : content);

  return (
    <GoTo.Provider value={showSection}>
    <div className={styles.page}>
      {pageHeader}

      <div className={`lh-card ${styles.card}`}>
        {picker}
        {yearLoading ? <LoadingState label={copy.loading} rows={1} /> : null}
        <div className={styles.checkHead}>
          <Badge tone={approved ? "positive" : data.snapshot ? "warning" : "neutral"}>{approved ? copy.status.badgeApproved : data.snapshot ? copy.status.badgeReopened : copy.status.badgeNot}</Badge>
          {approved ? <span>{fill(copy.status.approved, { date: formatDate(data.snapshot!.approvedAt, locale) })}</span> : data.snapshot ? null : <span>{copy.status.notApproved}</span>}
        </div>
        {approved ? (
          <details className="lh-disclosure">
            <summary>{copy.status.fingerprint}</summary>
            <p className={styles.detail}>{data.snapshot!.sha256.slice(0, 12)}</p>
          </details>
        ) : null}
        {!approved && data.snapshot ? <Notice tone="warning">{copy.status.invalid}</Notice> : null}
        {approved ? <Notice tone="info" action={<JumpLink id="approve">{copy.jump.approve}</JumpLink>}>{copy.status.locked}</Notice> : null}
        <p>{openChecks.length === 0 ? copy.checks.allDone : fill(copy.checks.progress, { open: openChecks.length, total: data.checks.length })}</p>
        <nav aria-label={copy.jump.label} className={styles.jump}>
          {SECTIONS.map((id) => <JumpLink key={id} id={id} current={shownSection === id}>{copy.jump[id]}</JumpLink>)}
        </nav>
      </div>

      <div className={`${styles.page} ${yearLoading ? styles.busy : ""}`} aria-busy={yearLoading}>
        {section("checks", copy.checks.title, null, (
          <ul className={styles.checks}>
            {data.checks.map((check) => {
              const fix = CHECK_FIX[check.key];
              const fixLabel = checkFixLabel(check.key, locale);
              const todo = checkTodo(check.key, locale);
              return (
                <li key={check.key} id={`check-${check.key}`} className="lh-inset">
                  <div className={styles.checkHead}>
                    <strong>{checkName(check.key, locale)}</strong>
                    {checkBadge(check.status)}
                  </div>
                  {check.status === "open" && todo ? <p>{todo}</p> : null}
                  <p className={styles.detail}>{humanizeServerText(locale === "es" ? check.es : check.detail, locale)}</p>
                  {check.status === "open" && !approved ? (
                    <>
                      {fix && fixLabel ? (fix.anchor
                        ? <JumpLink id={fix.href.slice(1)} variant="secondary">{fixLabel}</JumpLink>
                        : <ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}${fix.href}`)}>{fixLabel}</ButtonLink>) : null}
                      <details className={`lh-disclosure ${styles.notes}`} open={notes[check.key] !== undefined}>
                        <summary>{copy.checks.noteToggle}</summary>
                        <Field label={copy.checks.note}>
                          {(control) => <Textarea {...control} rows={3} value={notes[check.key] ?? ""} onChange={(event) => setNotes({ ...notes, [check.key]: event.target.value })} />}
                        </Field>
                      </details>
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ))}

        {section("unpaid", copy.unpaid.title, copy.unpaid.why, (
          <>
            {unpaidTable("owed", data.unpaid.creditors)}
            {unpaidTable("owedToYou", data.unpaid.debtors)}
            {problemFor("unpaid")}
            <div className="lh-actions">
              <Button variant="secondary" busy={busy === "confirm_unpaid"} onClick={() => void confirmUnpaid()}>{copy.unpaid.confirm}</Button>
            </div>
          </>
        ))}

        {section("stock", copy.stock.title, copy.stock.why, (
          <>
            <ul className={styles.figures}>
              <li>{fill(copy.stock.opening, { amount: formatMoney(data.stock.openingPence) })}</li>
              <li>{fill(copy.stock.purchases, { amount: formatMoney(data.stock.purchasesPence) })}</li>
              <li>{fill(copy.stock.closing, { amount: formatMoney(data.stock.closingPence) })} {explain("yearend.stock_closing")}</li>
              <li><strong>{fill(copy.stock.sold, { amount: formatMoney(data.stock.costOfGoodsSoldPence) })}</strong> {explain("yearend.cost_of_goods_sold")}</li>
            </ul>
            <form className={styles.stack} onSubmit={saveStock} noValidate>
              <div className={styles.fields}>
                <Field label={copy.stock.label} error={errors.stock}>
                  {(control) => <AmountInput {...control} value={stockText} onValueChange={(value) => { setStockText(value); clear("stock"); }} />}
                </Field>
              </div>
              {problemFor("stock")}
              <div className="lh-actions"><Button variant="secondary" type="submit" busy={busy === "stock"}>{copy.stock.save}</Button></div>
            </form>
          </>
        ))}

        {section("assets", copy.assets.title, copy.assets.why, (
          <>
            <DataTable
              caption={copy.assets.title}
              captionHidden
              rows={data.assets}
              rowKey={(row) => row.asset.id}
              empty={<p>{copy.assets.none}</p>}
              columns={[
                { key: "what", header: copy.assets.description, primary: true, cell: (row) => row.asset.description },
                { key: "date", header: copy.assets.date, cell: (row) => formatDate(row.asset.acquiredOn, locale) },
                { key: "cost", header: copy.assets.cost, align: "end", cell: (row) => formatMoney(row.asset.costPence) },
                { key: "book", header: copy.assets.bookValue, align: "end", cell: (row) => formatMoney(row.bookValuePence) },
              ]}
            />
            {data.assets.length > 0 ? <p>{explain("yearend.asset_book_value")}</p> : null}
            <form className={styles.stack} ref={assetForm} onSubmit={assetFlow.onSubmit(addAsset)} noValidate>
              <FormSteps
                flow={assetFlow}
                end={(
                  <>
                    {problemFor("assets")}
                    <div className="lh-actions"><Button variant="secondary" type="submit" busy={busy === "create_asset"}>{copy.assets.add}</Button></div>
                  </>
                )}
              >
              <div className={styles.fields}>
                <FormStep n={0}>
                <Field label={copy.assets.description} error={errors["asset.description"]}>
                  {(control) => <TextInput {...control} value={asset.description} onChange={(event) => { setAsset({ ...asset, description: event.target.value }); clear("asset.description"); }} />}
                </Field>
                </FormStep>
                <FormStep n={1}>
                <Field label={copy.assets.date} error={errors["asset.date"]}>
                  {(control) => <TextInput {...control} type="date" value={asset.acquiredOn} onChange={(event) => { setAsset({ ...asset, acquiredOn: event.target.value }); clear("asset.date"); }} />}
                </Field>
                <Field label={copy.assets.cost} error={errors["asset.cost"]}>
                  {(control) => <AmountInput {...control} value={asset.cost} onValueChange={(value) => { setAsset({ ...asset, cost: value }); clear("asset.cost"); }} />}
                </Field>
                </FormStep>
                <FormStep n={2}>
                <Field label={copy.assets.rate} error={errors["asset.rate"]}>
                  {(control) => <TextInput {...control} inputMode="decimal" value={asset.rate} onChange={(event) => { setAsset({ ...asset, rate: event.target.value }); clear("asset.rate"); }} />}
                </Field>
                <Field label={copy.assets.private} error={errors["asset.private"]}>
                  {(control) => <TextInput {...control} inputMode="decimal" value={asset.privateUse} onChange={(event) => { setAsset({ ...asset, privateUse: event.target.value }); clear("asset.private"); }} />}
                </Field>
                </FormStep>
              </div>
              <FormStep n={0}>
                <label className="lh-choice"><input type="checkbox" checked={asset.isCar} onChange={(event) => setAsset({ ...asset, isCar: event.target.checked })} />{copy.assets.car}</label>
              </FormStep>
              </FormSteps>
            </form>
            <form className={styles.stack} onSubmit={sellAsset} noValidate>
              <h3>{copy.assets.soldTitle}</h3>
              <div className={styles.fields}>
                <Field label={copy.assets.choose} error={errors["sale.asset"]}>
                  {(control) => (
                    <Select {...control} value={sale.assetId} onChange={(event) => { setSale({ ...sale, assetId: event.target.value }); clear("sale.asset"); }}>
                      <option value="">-</option>
                      {data.assets.map((row) => <option key={row.asset.id} value={row.asset.id}>{row.asset.description}</option>)}
                    </Select>
                  )}
                </Field>
                <Field label={copy.assets.soldDate} error={errors["sale.date"]}>
                  {(control) => <TextInput {...control} type="date" value={sale.date} onChange={(event) => { setSale({ ...sale, date: event.target.value }); clear("sale.date"); }} />}
                </Field>
                <Field label={copy.assets.soldFor} error={errors["sale.proceeds"]}>
                  {(control) => <AmountInput {...control} value={sale.proceeds} onValueChange={(value) => { setSale({ ...sale, proceeds: value }); clear("sale.proceeds"); }} />}
                </Field>
              </div>
              <div className="lh-actions"><Button variant="secondary" type="submit" busy={busy === "dispose_asset"}>{copy.assets.sold}</Button></div>
            </form>
            <div className="lh-actions">
              <Button variant="secondary" busy={busy === "depreciation"} onClick={() => void act("assets", { action: "depreciation" }, { success: (json) => fill(copy.done.depreciation, { amount: formatMoney((json as { totalPence: number }).totalPence) }) })}>{copy.assets.depreciation}</Button>
              <Button variant="secondary" busy={busy === "allowances"} onClick={() => void act("assets", { action: "allowances" })}>{copy.assets.allowances}</Button>
              <Button variant="secondary" busy={busy === "confirm_assets"} onClick={() => void act("assets", { action: "confirm_assets" })}>{copy.assets.reviewed}</Button>
            </div>
          </>
        ))}

        {section("prepayments", copy.prepayments.title, copy.prepayments.why, (
          <>
            {data.apportionments.proposals.length === 0 ? <p>{copy.prepayments.none}</p> : (
              <ul className={styles.proposals}>
                {data.apportionments.proposals.map((proposal) => (
                  <li key={proposal.key}>
                    <span>{fill(copy.prepayments.proposal, { description: proposal.description, amount: formatMoney(proposal.amountPence), kind: copy.prepayments[proposal.kind] })}</span>
                    <div className="lh-row-actions"><Button variant="secondary" busy={busy === "confirm_apportionment"} onClick={() => void act("prepayments", { action: "confirm_apportionment", key: proposal.key })}>{copy.prepayments.confirm}</Button></div>
                  </li>
                ))}
              </ul>
            )}
            {data.apportionments.suggestions.map((suggestion) => {
              const key = `${suggestion.sourceId}:${suggestion.account}`;
              const value = coverage[key] ?? { from: suggestion.invoiceDate, months: "12" };
              return (
                <form key={key} className={styles.stack} onSubmit={(event) => saveCoverage(event, suggestion, key, value)} noValidate>
                  <p>{fill(copy.prepayments.suggestion, { description: suggestion.description, amount: formatMoney(suggestion.netPence) })}</p>
                  <div className={styles.fields}>
                    <Field label={copy.prepayments.from} error={errors[`cov:${key}:from`]}>
                      {(control) => <TextInput {...control} type="date" value={value.from} onChange={(event) => { setCoverage({ ...coverage, [key]: { ...value, from: event.target.value } }); clear(`cov:${key}:from`); }} />}
                    </Field>
                    <Field label={copy.prepayments.months} error={errors[`cov:${key}:months`]}>
                      {(control) => <TextInput {...control} inputMode="numeric" value={value.months} onChange={(event) => { setCoverage({ ...coverage, [key]: { ...value, months: event.target.value } }); clear(`cov:${key}:months`); }} />}
                    </Field>
                  </div>
                  <div className="lh-actions"><Button variant="secondary" type="submit" busy={busy === "coverage"}>{copy.prepayments.save}</Button></div>
                </form>
              );
            })}
            {problemFor("prepayments")}
          </>
        ))}

        {section("bridge", copy.bridge.title, copy.bridge.why, (
          <>
            <DataTable
              caption={copy.bridge.title}
              captionHidden
              rows={bridgeRows}
              rowKey={(row) => row.key}
              empty={null}
              columns={[
                { key: "line", header: copy.bridge.line, primary: true, cell: (row) => strong(row, row.label) },
                { key: "amount", header: copy.bridge.amount, align: "end", cell: (row) => strong(row, row.value) },
                { key: "more", header: copy.bridge.more, hideLabelInCard: true, cell: (row) => row.more },
              ]}
            />
            {bridge.questions.map((question) => {
              const answer = answers[question.key];
              return (
                <div key={question.key} className={styles.question}>
                  <Chips
                    label={`${fill(copy.bridge.question, { label: question.label })} (${formatMoney(question.amountPence)})`}
                    value={answer === undefined ? "" : answer ? "yes" : "no"}
                    options={[{ value: "yes", label: copy.bridge.yes }, { value: "no", label: copy.bridge.no }]}
                    onChange={(choice) => {
                      void act("bridge", { action: "entertaining", allowable: choice === "yes" }).then((result) => { if (result.ok) setAnswers((current) => ({ ...current, [question.key]: choice === "yes" })); });
                    }}
                  />
                  {answer === undefined ? <p className={styles.detail}>{question.answered ? copy.bridge.answered : copy.bridge.unanswered}</p> : null}
                </div>
              );
            })}
            {problemFor("bridge")}
          </>
        ))}

        <section className={`lh-card ${styles.card} ${away("opening")}`} id="opening" aria-labelledby="opening-title">
          <details className={`lh-disclosure ${styles.openingDisclosure}`}>
            <summary><h2 id="opening-title" tabIndex={-1} className={styles.summaryTitle}>{copy.opening.title}</h2></summary>
            <fieldset className={styles.plainFieldset} disabled={approved}>
              <p className={styles.detail}>{copy.opening.why}</p>
              <form className={styles.stack} ref={openingForm} onSubmit={openingFlow.onSubmit(saveOpening)} noValidate>
                <FormSteps
                  flow={openingFlow}
                  end={(
                    <>
                      {savedOpening ? <Notice tone="success">{savedOpening}</Notice> : null}
                      {problemFor("opening")}
                      <div className="lh-actions"><Button variant="secondary" type="submit" busy={busy === "opening_position"}>{copy.opening.save}</Button></div>
                    </>
                  )}
                >
                <FormStep n={[firstStep, firstStep + 1]}>
                <div className={styles.fields}>
                  <FormStep n={firstStep}>
                  {accounts.map((account) => (
                    <Field key={account.id} label={fill(copy.opening.bank, { name: account.name })}>
                      {(control) => (
                        <AmountInput {...control} signed signLabels={{ positive: copy.opening.inCredit, negative: copy.opening.overdrawn }} value={opening.banks[account.id] ?? ""}
                          onValueChange={(value) => setOpening({ ...opening, banks: { ...opening.banks, [account.id]: value } })} />
                      )}
                    </Field>
                  ))}
                  </FormStep>
                  <FormStep n={firstStep + 1}>
                  <Field label={copy.opening.stock}>
                    {(control) => <AmountInput {...control} value={opening.stock} onValueChange={(value) => setOpening({ ...opening, stock: value })} />}
                  </Field>
                  </FormStep>
                </div>
                </FormStep>
                <FormStep n={[firstStep + 2, firstStep + 3]}>
                <div className={styles.fields}>
                  <FormStep n={firstStep + 2}>
                  <Field label={copy.opening.supplierRef} error={errors["opening.ref"]}>
                    {(control) => <TextInput {...control} value={opening.ref} onChange={(event) => { setOpening({ ...opening, ref: event.target.value }); clear("opening.ref"); }} />}
                  </Field>
                  <Field label={copy.opening.supplierDate} error={errors["opening.date"]}>
                    {(control) => <TextInput {...control} type="date" value={opening.date} onChange={(event) => { setOpening({ ...opening, date: event.target.value }); clear("opening.date"); }} />}
                  </Field>
                  </FormStep>
                  <FormStep n={firstStep + 3}>
                  <Field label={copy.opening.supplierAmount} error={errors["opening.amount"]}>
                    {(control) => <AmountInput {...control} value={opening.amount} onValueChange={(value) => { setOpening({ ...opening, amount: value }); clear("opening.amount"); }} />}
                  </Field>
                  </FormStep>
                </div>
                </FormStep>
                </FormSteps>
              </form>
            </fieldset>
          </details>
        </section>

        <section className={`lh-card ${styles.card} ${away("approve")}`} id="approve" aria-labelledby="approve-title">
          <h2 id="approve-title" tabIndex={-1}>{copy.approve.title}</h2>
          <p className={styles.detail}>{copy.approve.why}</p>
          {openChecks.length > 0 && !approved ? (
            <Notice tone="warning">
              {copy.approve.refused}
              <ul className={styles.figures}>
                {openChecks.map((check) => <li key={check.key}><a href={`#check-${check.key}`} onClick={(event) => { event.preventDefault(); showSection("checks"); document.getElementById(`check-${check.key}`)?.scrollIntoView({ block: "start" }); }}>{checkName(check.key, locale)}</a></li>)}
              </ul>
            </Notice>
          ) : null}
          {problemFor("approve")}
          <div className="lh-actions">
            <Button variant="primary" disabled={approved} onClick={() => { setApproveError(null); setApproveOpen(true); }}>{copy.approve.button}</Button>
          </div>
          {approved ? (
            <form className={styles.stack} onSubmit={(event) => void reopen(event)} noValidate>
              <h3>{copy.approve.reopenTitle}</h3>
              <p className={styles.detail}>{copy.approve.reopenWhy}</p>
              <Field label={copy.approve.reason} error={errors.reason}>
                {(control) => <TextInput {...control} maxLength={500} value={reason} onChange={(event) => { setReason(event.target.value); clear("reason"); }} />}
              </Field>
              <div className="lh-actions"><Button variant="secondary" type="submit" busy={busy === "reopen"}>{copy.approve.reopen}</Button></div>
            </form>
          ) : null}
        </section>
        {nextSection ? <div className={styles.next}><Button variant="secondary" fullWidth onClick={() => showSection(nextSection)}>{fill(copy.jump.next, { name: copy.jump[nextSection] })}</Button></div> : null}
      </div>

      <ConfirmDialog
        open={approveOpen}
        tone="default"
        title={fill(copy.approve.confirmTitle, { range })}
        body={<><p>{copy.approve.confirmBody}</p>{openChecks.length > 0 ? <p>{fill(copy.approve.confirmOpen, { count: openChecks.length })}</p> : null}</>}
        confirmLabel={copy.approve.confirm}
        cancelLabel={copy.approve.cancel}
        busy={busy === "approve"}
        error={approveError}
        onConfirm={() => void approve()}
        onCancel={() => setApproveOpen(false)}
      />
    </div>
    </GoTo.Provider>
  );
}
