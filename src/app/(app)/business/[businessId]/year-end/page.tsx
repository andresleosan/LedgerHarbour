"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { messages } from "@/i18n/config";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import type { AssetRegisterRow } from "@/modules/yearend/assets";
import type { SavedOpening } from "@/modules/yearend/opening-position";
import type { Apportionment, CoverageSuggestion } from "@/modules/yearend/prepayments";
import type { StockPosition } from "@/modules/yearend/stock";
import type { TaxBridge } from "@/modules/yearend/tax-bridge";
import type { YearEndUnpaid } from "@/modules/yearend/unpaid";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import { formatDate, formatDateRange, formatMoney } from "@/ui/format";
import {
  AmountInput, Badge, Button, ButtonLink, Chips, ConfirmDialog, DataTable, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader,
  FormStep, FormSteps, Select, Textarea, TextInput, focusFirstInvalid, useConfirm, useFormSteps, useSendKey, useToast, withFields,
} from "@/ui/primitives";
import { labelFrom } from "@/ui/labels/human-label";
import { RowChevron } from "@/ui/RowChevron";
import { ReadOnlyFields } from "@/ui/shell/ReadOnlyFields";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";
import { Fold, goToSection } from "../calendar/Fold";
import { FigureLink } from "../gst/FigureLink";
import { choiceText, paysStaff } from "../movements/review/pending-lines-shared";

import { CHECK_FIX, checkFixLabel, checkName, openSteps, stepTodo } from "./checks";
import styles from "./year-end.module.css";

type Overview = {
  year: { id: string; startDate: string; endDate: string };
  checks: Array<{ key: string; status: "done" | "open" | "not_applicable"; detail: string; es: string; fix?: string }>;
  unpaid: YearEndUnpaid;
  stock: StockPosition;
  taxBridge: TaxBridge;
  assets: AssetRegisterRow[];
  apportionments: { proposals: Apportionment[]; suggestions: CoverageSuggestion[] };
  opening: SavedOpening | null;
  snapshot: { sha256: string; valid: boolean; invalidatedAt: string | null; approvedAt: string } | null;
};

type MoneyAccount = { id: string; name: string };
type Problem = { section: string; text: string };
type ActResult = { ok: boolean; json: unknown; text: string | null };
type ActOptions = { success?: string | ((json: unknown) => string) | null; after?: () => Promise<string | null> };

const EMPTY_ASSET = { description: "", acquiredOn: "", cost: "", rate: "", isCar: false, privateUse: "" };
const EMPTY_SALE = { assetId: "", date: "", proceeds: "" };
const EMPTY_OPENING = { banks: {} as Record<string, string>, ref: "", date: "", amount: "", stock: "" };

/** The form as it was saved: saving again replaces the whole position. */
const openingFrom = (saved: SavedOpening | null) => (saved === null ? EMPTY_OPENING : {
  banks: Object.fromEntries(saved.bank.map((line) => [line.accountId, formatPence(line.pence)])),
  stock: saved.stockPence === 0 ? "" : formatPence(saved.stockPence),
  ref: saved.supplier?.reference ?? "", date: saved.supplier?.date ?? "", amount: saved.supplier ? formatPence(saved.supplier.pence) : "",
});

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

function JumpLink({ id, className, children }: { id: string; className: string; children: ReactNode }) {
  return <a className={className} href={`#${id}`} onClick={(event) => { event.preventDefault(); goToSection(id); }}>{children}</a>;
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
  const figure = (key: string, pence: number, context: string) => <FigureLink businessId={businessId} figureKey={key} pence={pence} locale={locale} context={context} />;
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
  // The same asset sent again after a lost answer is the same row of the register.
  const assetKey = useSendKey(`asset:${businessId}`);
  const assetForm = useRef<HTMLFormElement>(null);
  const openingForm = useRef<HTMLFormElement>(null);
  const assetFlow = useFormSteps({
    steps: withFields(copy.assets.steps, ["asset.description"], ["asset.date", "asset.cost"], ["asset.rate", "asset.private"]),
    formRef: assetForm, errors, validate: assetErrors, onErrors: setErrors, resetKey: `${yearId}:${data?.assets.length}`,
  });
  // Without an account there is no balance to ask for.
  const firstStep = accounts.length > 0 ? 0 : -1;
  const openingFlow = useFormSteps({
    steps: withFields(copy.opening.steps, [], [], ["opening.ref", "opening.date", "opening.amount"]).slice(-firstStep),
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

  /** One year's overview and its accounts. Only the newest request may write its answer. `fresh` also fills the opening form with what is saved. */
  const loadYear = useCallback(async (id: string, fresh = false): Promise<boolean> => {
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
    if (fresh) setOpening(openingFrom(loaded.opening));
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
      await loadYear(list[0].id, true);
    } catch { setView("failed"); }
  }, [api, loadYear]);

  useEffect(() => { void init(); }, [init]);

  const changeYear = async (id: string) => {
    setYearId(id);
    setYearError(null);
    resetForms();
    setYearLoading(true);
    try { await loadYear(id, true); } catch { setView("failed"); } finally { setYearLoading(false); }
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
      const text = messages[locale].ui.common.offline;
      setProblem({ section, text });
      return { ok: false, json: null, text };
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

  const pageHeader = <PageHeader title={copy.title} />;
  if (view === "loading") return <div className={compact.page}>{pageHeader}<LoadingState label={copy.loading} /></div>;
  if (view === "forbidden") {
    return <div className={compact.page}>{pageHeader}<EmptyState title={copy.forbiddenTitle} body={copy.forbidden} action={<ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}`)}>{copy.backHome}</ButtonLink>} /></div>;
  }
  if (view === "failed") {
    return <div className={compact.page}>{pageHeader}<ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: copy.retry, onClick: () => void init() }} /></div>;
  }
  if (years.length === 0) {
    return (
      <div className={compact.page}>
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
      <div className={compact.page}>
        {pageHeader}
        {picker}
        {yearError
          ? <ErrorState title={copy.loadErrorTitle} body={yearError} retry={{ label: copy.retry, onClick: () => void changeYear(yearId) }} />
          : <LoadingState label={copy.loading} />}
      </div>
    );
  }

  const openChecks = data.checks.filter((check) => check.status === "open");
  const settled = data.checks.filter((check) => check.status !== "open");
  const steps = openSteps(data.checks);
  const unexplained = openChecks.filter((check) => !notes[check.key]?.trim()).length;
  const approved = data.snapshot !== null && data.snapshot.valid;
  const bridge = data.taxBridge;
  const range = formatDateRange(data.year.startDate, data.year.endDate, locale);
  const checkState = (key: string) => data.checks.find((check) => check.key === key)?.status;
  const stateBadge = (keys: string[]) => {
    const open = keys.some((key) => checkState(key) === "open");
    return <Badge tone={open ? "warning" : "positive"}>{open ? copy.checks.open : copy.checks.done}</Badge>;
  };
  const section = (id: string, title: string, side: ReactNode, why: string, children: ReactNode) => (
    <Fold id={id} title={title} side={side}>
      <p className={compact.muted}>{why}</p>
      <fieldset className={styles.plainFieldset} disabled={approved}>{children}</fieldset>
    </Fold>
  );

  const toSort = data.apportionments.proposals.length + data.apportionments.suggestions.length;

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
    const body = { description: asset.description, acquiredOn: asset.acquiredOn, costPence: cost, depreciationRatePercent: rate, privateUsePercent: privateUse ?? 0, isCar: asset.isCar };
    void act("asset-new", { action: "create_asset", asset: { id: assetKey.of(body), ...body } })
      .then((result) => { if (result.ok) { assetKey.done(); setAsset(EMPTY_ASSET); } });
  };

  const sellAsset = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const proceeds = penceOf(sale.proceeds);
    if (!sale.assetId) found["sale.asset"] = copy.fields.asset;
    if (!sale.date) found["sale.date"] = copy.fields.date;
    if (proceeds === null) found["sale.proceeds"] = copy.fields.amountRequired;
    if (invalid(event, found)) return;
    void act("asset-sold", { action: "dispose_asset", assetId: sale.assetId, date: sale.date, proceedsPence: proceeds })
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

  /** What a pay run is owed has nobody's name: it is called as in «Por revisar», by its month, which ends its reference. */
  const payOf = ({ source, id, reference }: YearEndUnpaid["creditors"]["items"][number]): string | null =>
    paysStaff(source, messages[locale].review) && reference ? choiceText({ kind: "invoice", source, itemId: id }, reference.slice(-7), messages[locale].review, locale) : null;

  const unpaidTable = (key: "owed" | "owedToYou", side: YearEndUnpaid["creditors"]) => (
    <div className={compact.stack} key={key}>
      <h3 className={compact.subtitle}>{copy.unpaid[key]}</h3>
      <div className={compact.table}><DataTable
        compact
        caption={copy.unpaid[key]}
        captionHidden
        rows={side.items}
        rowKey={(item) => `${item.source}:${item.id}`}
        empty={<p>{copy.unpaid.none}</p>}
        columns={[
          { key: "who", header: copy.unpaid.who, primary: true, cell: (item) => payOf(item) ?? (item.contactName || copy.unpaid.noName) },
          { key: "reference", header: copy.unpaid.reference, hideLabelInCard: true, cell: (item) => (payOf(item) ? "" : item.reference ?? "") },
          { key: "date", header: copy.unpaid.date, hideLabelInCard: true, cell: (item) => formatDate(item.date, locale) },
          { key: "amount", header: copy.unpaid.amount, align: "end", cell: (item) => formatMoney(item.owedPence) },
        ]}
      /></div>
      <p className={compact.strong}>{copy.unpaid.total} {figure(key === "owed" ? "yearend.unpaid_owed" : "yearend.unpaid_owed_to_you", side.totalPence, copy.unpaid[key])}</p>
      {!side.ties ? <Notice tone="warning">{fill(copy.unpaid.mismatch, { listed: formatMoney(side.listedPence), books: formatMoney(side.ledgerPence) })}</Notice> : null}
    </div>
  );

  type BridgeRow = { key: string; label: string; guidance?: string | null; figure: string; pence: number; total?: boolean };
  const bridgeRows: BridgeRow[] = [
    { key: "profit", label: copy.bridge.profit, figure: "yearend.profit", pence: bridge.accountingProfitPence },
    ...bridge.addBacks.map((line) => ({ key: `addback:${line.label}`, label: `${copy.bridge.addBack}: ${line.label}`, guidance: line.guidanceUrl, figure: "yearend.add_back", pence: line.pence })),
    { key: "allowances", label: copy.bridge.allowances, figure: "yearend.allowances", pence: -bridge.capitalAllowancesPence },
    { key: "losses", label: copy.bridge.losses, figure: "yearend.losses", pence: -bridge.lossesBroughtForwardPence },
    { key: "taxable", label: copy.bridge.taxable, figure: "yearend.taxable", pence: bridge.taxableProfitPence, total: true },
  ];

  return (
    <div className={compact.page}>
      {pageHeader}

      <div className={styles.top}>
        {picker}
        <div className={styles.state}>
          <Badge tone={approved ? "positive" : data.snapshot ? "warning" : "neutral"}>{approved ? copy.status.badgeApproved : data.snapshot ? copy.status.badgeReopened : copy.status.badgeNot}</Badge>
          {approved ? <span className={compact.muted}>{fill(copy.status.approved, { date: formatDate(data.snapshot!.approvedAt, locale) })}</span> : null}
        </div>
      </div>
      {yearLoading ? <LoadingState label={copy.loading} rows={1} /> : null}
      {!approved && data.snapshot ? <Notice tone="warning">{copy.status.invalid}</Notice> : null}
      {approved ? <Notice tone="info">{copy.status.locked}</Notice> : null}

      <ReadOnlyFields>
      <div className={`${compact.stack} ${yearLoading ? compact.busy : ""}`} aria-busy={yearLoading}>
        {steps.length > 0 && !approved ? (
          <section className={`lh-card ${compact.tight}`} id="checks" aria-labelledby="checks-title">
            <h2 className={compact.title} id="checks-title" tabIndex={-1}>{fill(steps.length === 1 ? copy.checks.pendingOne : copy.checks.pending, { count: steps.length })}</h2>
            <ul className={compact.rows}>
              {steps.map((step) => {
                const fix = CHECK_FIX[step.key];
                const fixLabel = checkFixLabel(step.key, locale);
                const todo = stepTodo(step, locale) ?? checkName(step.checks[0].key, locale);
                const words = <><span className={compact.main}>{todo}</span><span className="sr-only">. {fixLabel}</span><RowChevron /></>;
                return (
                  <li key={step.key} id={`check-${step.key}`} data-checks={step.checks.map((check) => check.key).join(" ")}>
                    <div className={`${compact.row} ${styles.step}`}>
                      {fix && fixLabel
                        ? fix.anchor
                          ? <JumpLink id={fix.href.slice(1)} className={styles.stepLink}>{words}</JumpLink>
                          : <Link className={styles.stepLink} href={hrefFor(`/business/${businessId}${fix.href}`)}>{words}</Link>
                        : <p className={compact.main}>{todo}</p>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {settled.length > 0 ? (
          <div className={`lh-card ${compact.folds}`}>
            <Fold id="checks-done" title={openChecks.length === 0 ? copy.checks.allDone : fill(settled.length === 1 ? copy.checks.fineOne : copy.checks.fine, { count: settled.length })}>
              <ul className={compact.rows}>
                {settled.map((check) => (
                  <li className={compact.row} key={check.key} id={`check-${check.key}`} data-checks={check.key}>
                    <div className={compact.main}>
                      <p className={compact.name}>{checkName(check.key, locale)}</p>
                      <p className={compact.muted}>{humanizeServerText(locale === "es" ? check.es : check.detail, locale)}</p>
                    </div>
                    <Badge tone={check.status === "done" ? "positive" : "neutral"}>{check.status === "done" ? copy.checks.done : copy.checks.not_applicable}</Badge>
                  </li>
                ))}
              </ul>
            </Fold>
          </div>
        ) : null}

        <div className={`lh-card ${compact.folds}`}>
        {section("unpaid", copy.unpaid.title, stateBadge(["unpaid_suppliers_confirmed", "unpaid_customers_confirmed", "unpaid_lists_confirmed"]), copy.unpaid.why, (
          <>
            {unpaidTable("owed", data.unpaid.creditors)}
            {unpaidTable("owedToYou", data.unpaid.debtors)}
            {problemFor("unpaid")}
            <div className="lh-actions">
              <Button variant="secondary" busy={busy === "confirm_unpaid"} onClick={() => void confirmUnpaid()}>{copy.unpaid.confirm}</Button>
            </div>
          </>
        ))}

        {section("stock", copy.stock.title, stateBadge(["stock_entered"]), copy.stock.why, (
          <>
            <dl className={compact.figures}>
              <div><dt>{copy.stock.opening}</dt><dd>{formatMoney(data.stock.openingPence)}</dd></div>
              <div><dt>{copy.stock.purchases}</dt><dd>{formatMoney(data.stock.purchasesPence)}</dd></div>
              <div><dt>{copy.stock.closing}</dt><dd>{figure("yearend.stock_closing", data.stock.closingPence, copy.stock.closing)}</dd></div>
              <div className={compact.strong}><dt>{copy.stock.sold}</dt><dd>{figure("yearend.cost_of_goods_sold", data.stock.costOfGoodsSoldPence, copy.stock.sold)}</dd></div>
            </dl>
            <form className={compact.stack} onSubmit={saveStock} noValidate>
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

        {section("assets", copy.assets.title, stateBadge(["assets_reviewed"]), copy.assets.why, (
          <>
            <div className={compact.table}><DataTable
              compact
              caption={copy.assets.title}
              captionHidden
              rows={data.assets}
              rowKey={(row) => row.asset.id}
              empty={<p>{copy.assets.none}</p>}
              columns={[
                { key: "what", header: copy.assets.description, primary: true, cell: (row) => row.asset.description },
                { key: "date", header: copy.assets.date, hideLabelInCard: true, cell: (row) => formatDate(row.asset.acquiredOn, locale) },
                { key: "cost", header: copy.assets.cost, align: "end", cell: (row) => formatMoney(row.asset.costPence) },
                { key: "book", header: copy.assets.bookValue, align: "end", cell: (row) => figure("yearend.asset_book_value", row.bookValuePence, row.asset.description) },
              ]}
            /></div>
            {problemFor("assets")}
            <div className="lh-actions">
              <Button variant="secondary" busy={busy === "confirm_assets"} onClick={() => void act("assets", { action: "confirm_assets" })}>{copy.assets.reviewed}</Button>
              <Button variant="quiet" busy={busy === "depreciation"} onClick={() => void act("assets", { action: "depreciation" }, { success: (json) => fill(copy.done.depreciation, { amount: formatMoney((json as { totalPence: number }).totalPence) }) })}>{copy.assets.depreciation}</Button>
              <Button variant="quiet" busy={busy === "allowances"} onClick={() => void act("assets", { action: "allowances" })}>{copy.assets.allowances}</Button>
            </div>
            <details className="lh-disclosure">
            <summary>{copy.assets.addTitle}</summary>
            <form className={compact.stack} ref={assetForm} onSubmit={assetFlow.onSubmit(addAsset)} noValidate>
              <FormSteps
                flow={assetFlow}
                end={(
                  <>
                    {problemFor("asset-new")}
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
                <Field label={copy.assets.rate} optional error={errors["asset.rate"]}>
                  {(control) => <TextInput {...control} inputMode="decimal" value={asset.rate} onChange={(event) => { setAsset({ ...asset, rate: event.target.value }); clear("asset.rate"); }} />}
                </Field>
                <Field label={copy.assets.private} optional error={errors["asset.private"]}>
                  {(control) => <TextInput {...control} inputMode="decimal" value={asset.privateUse} onChange={(event) => { setAsset({ ...asset, privateUse: event.target.value }); clear("asset.private"); }} />}
                </Field>
                </FormStep>
              </div>
              <FormStep n={0}>
                <label className="lh-choice"><input type="checkbox" checked={asset.isCar} onChange={(event) => setAsset({ ...asset, isCar: event.target.checked })} />{copy.assets.car}</label>
              </FormStep>
              </FormSteps>
            </form>
            </details>
            {data.assets.length > 0 ? <details className="lh-disclosure">
            <summary>{copy.assets.soldTitle}</summary>
            <form className={compact.stack} onSubmit={sellAsset} noValidate>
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
              {problemFor("asset-sold")}
              <div className="lh-actions"><Button variant="secondary" type="submit" busy={busy === "dispose_asset"}>{copy.assets.sold}</Button></div>
            </form>
            </details> : null}
          </>
        ))}

        {section("prepayments", copy.prepayments.title, toSort > 0 ? <Badge tone="warning">{fill(toSort === 1 ? copy.prepayments.toSortOne : copy.prepayments.toSort, { count: toSort })}</Badge> : copy.prepayments.none, copy.prepayments.why, (
          <>
            {data.apportionments.proposals.length === 0 ? null : (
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
                <form key={key} className={compact.stack} onSubmit={(event) => saveCoverage(event, suggestion, key, value)} noValidate>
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

        {section("bridge", copy.bridge.title, formatMoney(bridge.taxableProfitPence), copy.bridge.why, (
          <>
            <dl className={compact.figures}>
              {bridgeRows.map((row) => (
                <div className={row.total ? compact.strong : undefined} key={row.key}>
                  <dt>{row.label}{row.guidance ? <> <ButtonLink variant="quiet" external href={row.guidance}>{copy.bridge.guidance}</ButtonLink></> : null}</dt>
                  <dd>{figure(row.figure, row.pence === 0 ? 0 : row.pence, row.label)}</dd>
                </div>
              ))}
            </dl>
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
                  {answer === undefined ? <p className={compact.muted}>{question.answered ? copy.bridge.answered : copy.bridge.unanswered}</p> : null}
                </div>
              );
            })}
            {problemFor("bridge")}
          </>
        ))}

        {section("opening", copy.opening.title, copy.opening.side, copy.opening.why, (
              <form className={compact.stack} ref={openingForm} onSubmit={openingFlow.onSubmit(saveOpening)} noValidate>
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
                <FormStep n={firstStep + 2}>
                <div className={styles.fields}>
                  <Field label={copy.opening.supplierRef} error={errors["opening.ref"]}>
                    {(control) => <TextInput {...control} value={opening.ref} onChange={(event) => { setOpening({ ...opening, ref: event.target.value }); clear("opening.ref"); }} />}
                  </Field>
                  <Field label={copy.opening.supplierDate} error={errors["opening.date"]}>
                    {(control) => <TextInput {...control} type="date" value={opening.date} onChange={(event) => { setOpening({ ...opening, date: event.target.value }); clear("opening.date"); }} />}
                  </Field>
                  <Field label={copy.opening.supplierAmount} error={errors["opening.amount"]}>
                    {(control) => <AmountInput {...control} value={opening.amount} onValueChange={(value) => { setOpening({ ...opening, amount: value }); clear("opening.amount"); }} />}
                  </Field>
                </div>
                </FormStep>
                </FormSteps>
              </form>
        ))}
        </div>

        <section className={`lh-card ${compact.stack}`} id="approve" aria-labelledby="approve-title">
          <h2 className={compact.title} id="approve-title" tabIndex={-1}>{approved ? copy.approve.reopenTitle : copy.approve.title}</h2>
          {approved ? (
            <form className={compact.stack} onSubmit={(event) => void reopen(event)} noValidate>
              <p className={compact.muted}>{copy.approve.reopenWhy}</p>
              <Field label={copy.approve.reason} error={errors.reason}>
                {(control) => <TextInput {...control} maxLength={500} value={reason} onChange={(event) => { setReason(event.target.value); clear("reason"); }} />}
              </Field>
              {problemFor("approve")}
              <div className="lh-actions"><Button variant="secondary" type="submit" busy={busy === "reopen"}>{copy.approve.reopen}</Button></div>
              <details className="lh-disclosure">
                <summary>{copy.status.fingerprint}</summary>
                <p className={compact.muted}>{data.snapshot!.sha256.slice(0, 12)}</p>
              </details>
            </form>
          ) : (
            <>
              <p className={unexplained > 0 ? undefined : compact.muted} id="approve-why">{unexplained > 0 ? fill(steps.length === 1 ? copy.approve.notYetOne : copy.approve.notYet, { count: steps.length }) : copy.approve.why}</p>
              {steps.length > 0 ? (
                <details className="lh-disclosure" id="notes">
                  <summary>{copy.checks.noteToggle}</summary>
                  <div className={styles.moreBody}>
                    <p className={compact.muted}>{copy.checks.note}</p>
                    {steps.map((step) => (
                      <Field key={step.key} label={stepTodo(step, locale) ?? checkName(step.checks[0].key, locale)} hint={step.checks.map((check) => humanizeServerText(locale === "es" ? check.es : check.detail, locale)).join(" ")}>
                        {(control) => <Textarea {...control} rows={2} value={notes[step.checks[0].key] ?? ""} onChange={(event) => { const text = event.target.value; setNotes((current) => ({ ...current, ...Object.fromEntries(step.checks.map((check) => [check.key, text])) })); }} />}
                      </Field>
                    ))}
                  </div>
                </details>
              ) : null}
              {problemFor("approve")}
              <div className="lh-actions">
                <Button variant="primary" disabled={unexplained > 0} aria-describedby="approve-why" onClick={() => { setApproveError(null); setApproveOpen(true); }}>{copy.approve.button}</Button>
              </div>
            </>
          )}
        </section>
      </div>
      </ReadOnlyFields>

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
  );
}
