"use client";

import { use, useCallback, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import type { AssetRegisterRow } from "@/modules/yearend/assets";
import type { TaxBridge } from "@/modules/yearend/tax-bridge";
import type { StockPosition } from "@/modules/yearend/stock";
import type { YearEndUnpaid } from "@/modules/yearend/unpaid";
import type { Apportionment, CoverageSuggestion } from "@/modules/yearend/prepayments";
import { ExplainLink } from "@/modules/experience/ui/ExplainLink";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "./year-end.module.css";

type Overview = {
  year: { id: string; startDate: string; endDate: string };
  checks: Array<{ key: string; status: "done" | "open" | "not_applicable"; detail: string }>;
  unpaid: YearEndUnpaid;
  stock: StockPosition;
  taxBridge: TaxBridge;
  assets: AssetRegisterRow[];
  apportionments: { proposals: Apportionment[]; suggestions: CoverageSuggestion[] };
  snapshot: { sha256: string; valid: boolean; invalidatedAt: string | null; approvedAt: string } | null;
};

type MoneyAccount = { id: string; name: string };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

export default function YearEndPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const copy = messages[locale].yearend;
  const api = `/api/businesses/${businessId}`;
  const [years, setYears] = useState<FinancialYear[]>([]);
  const [yearId, setYearId] = useState("");
  const [data, setData] = useState<Overview | null>(null);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "failed">("loading");
  const [problem, setProblem] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [asset, setAsset] = useState({ description: "", acquiredOn: "", cost: "", rate: "", isCar: false, privateUse: "" });
  const [sale, setSale] = useState({ assetId: "", date: "", proceeds: "" });
  const [coverage, setCoverage] = useState<Record<string, { from: string; months: string }>>({});
  const [stockText, setStockText] = useState("");
  const [opening, setOpening] = useState<{ banks: Record<string, string>; ref: string; date: string; amount: string; stock: string }>({ banks: {}, ref: "", date: "", amount: "", stock: "" });
  const [savedOpening, setSavedOpening] = useState<string | null>(null);

  const pounds = (pence: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "GBP", currencyDisplay: "narrowSymbol" }).format(formatPence(pence) as `${number}`);
  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const explain = (figureKey: string) => <ExplainLink businessId={businessId} figureKey={figureKey} locale={locale} />;
  const penceOf = (text: string): number | null => { try { return parsePounds(text.trim()); } catch { return null; } };

  const loadYear = useCallback(async (id: string) => {
    const response = await fetch(`${api}/year-end/${encodeURIComponent(id)}`);
    if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
    if (!response.ok) { setState("failed"); return; }
    setData(await response.json() as Overview);
    setState("ready");
  }, [api]);

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch(`${api}/financial-years`);
        if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
        if (!response.ok) { setState("failed"); return; }
        const list = (await response.json() as FinancialYear[]).sort((a, b) => b.startDate.localeCompare(a.startDate));
        setYears(list);
        if (list[0]) {
          setYearId(list[0].id);
          await loadYear(list[0].id);
          const moneyAccounts = await fetch(`${api}/money-accounts?yearId=${encodeURIComponent(list[0].id)}`);
          if (moneyAccounts.ok) setAccounts(await moneyAccounts.json() as MoneyAccount[]);
        } else {
          setState("ready");
        }
      } catch { setState("failed"); }
    })();
  }, [api, loadYear]);

  const act = async (body: Record<string, unknown>): Promise<boolean> => {
    setProblem(null);
    const response = await fetch(`${api}/year-end/${encodeURIComponent(yearId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      setProblem(fill(copy.error, { message: payload?.error?.message ?? response.statusText }));
      return false;
    }
    await loadYear(yearId);
    return true;
  };

  if (state === "loading") return <p>{copy.loading}</p>;
  if (state === "forbidden") return <p>{copy.forbidden}</p>;
  if (state === "failed") return <p>{copy.loadError} <button className={styles.button} onClick={() => location.reload()}>{copy.reload}</button></p>;
  if (!data) return <div className={styles.page}><h1>{copy.title}</h1><p>{copy.noYear}</p></div>;

  const checkName = (key: string) => (copy.checks.names as Record<string, string>)[key] ?? key;
  const openChecks = data.checks.filter((check) => check.status === "open");
  const approved = data.snapshot !== null && data.snapshot.valid;
  const bridge = data.taxBridge;
  const stockPence = (text: string) => penceOf(text);

  return (
    <div className={styles.page}>
      <h1>{copy.title}</h1>
      <p className={styles.why}>{copy.intro}</p>
      {problem ? <p className={styles.error} role="alert">{problem}</p> : null}

      <label className={styles.field}>{copy.year}
        <select value={yearId} onChange={(event) => { setYearId(event.target.value); setState("loading"); void loadYear(event.target.value); }}>
          {years.map((year) => <option key={year.id} value={year.id}>{date(year.startDate)} - {date(year.endDate)}</option>)}
        </select>
      </label>
      <p>{approved ? fill(copy.status.approved, { hash: data.snapshot!.sha256.slice(0, 12) }) : data.snapshot ? copy.status.invalid : copy.status.notApproved}</p>

      <section className={styles.section}>
        <h2>{copy.checks.title}</h2>
        <ul className={styles.checks}>
          {data.checks.map((check) => (
            <li key={check.key}>
              <span><strong>{checkName(check.key)}</strong> <span className={`${styles.badge} ${check.status === "open" ? styles.badgeOpen : check.status === "done" ? styles.badgeDone : ""}`}>{copy.checks[check.status]}</span></span>
              <span className={styles.why}>{check.detail}</span>
              {check.status === "open" && !approved ? (
                <label className={styles.field}>{copy.checks.note}
                  <textarea value={notes[check.key] ?? ""} onChange={(event) => setNotes({ ...notes, [check.key]: event.target.value })} />
                </label>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section}>
        <h2>{copy.unpaid.title}</h2>
        <p className={styles.why}>{copy.unpaid.why}</p>
        {([["owed", data.unpaid.creditors], ["owedToYou", data.unpaid.debtors]] as const).map(([key, side]) => (
          <div key={key}>
            <h3>{copy.unpaid[key]}</h3>
            {side.items.length === 0 ? <p>{copy.unpaid.none}</p> : (
              <table className={styles.table}><tbody>
                {side.items.map((item) => <tr key={`${item.source}:${item.id}`}><td>{item.contactName ?? ""}</td><td>{item.reference ?? ""}</td><td>{date(item.date)}</td><td className={styles.amount}>{pounds(item.owedPence)}</td></tr>)}
              </tbody></table>
            )}
            <p>{fill(copy.unpaid.total, { amount: pounds(side.totalPence) })} {explain(key === "owed" ? "yearend.unpaid_owed" : "yearend.unpaid_owed_to_you")}</p>
            {!side.ties ? <p className={styles.warning}>{fill(copy.unpaid.mismatch, { listed: pounds(side.totalPence), books: pounds(side.ledgerPence) })}</p> : null}
          </div>
        ))}
        <div className={styles.row}><button className={styles.button} disabled={approved} onClick={() => void act({ action: "confirm_unpaid" })}>{copy.unpaid.confirm}</button></div>
      </section>

      <section className={styles.section}>
        <h2>{copy.stock.title}</h2>
        <p className={styles.why}>{copy.stock.why}</p>
        <p>{fill(copy.stock.opening, { amount: pounds(data.stock.openingPence) })} · {fill(copy.stock.purchases, { amount: pounds(data.stock.purchasesPence) })} · {fill(copy.stock.closing, { amount: pounds(data.stock.closingPence) })} · <strong>{fill(copy.stock.sold, { amount: pounds(data.stock.costOfGoodsSoldPence) })}</strong> · {explain("yearend.stock_closing")} {explain("yearend.cost_of_goods_sold")}</p>
        <div className={styles.row}>
          <label className={styles.field}>{copy.stock.label}<input inputMode="decimal" value={stockText} onChange={(event) => setStockText(event.target.value)} /></label>
          <button className={styles.button} disabled={approved || stockPence(stockText) === null} onClick={() => void act({ action: "stock", closingPence: stockPence(stockText) })}>{copy.stock.save}</button>
        </div>
      </section>

      <section className={styles.section}>
        <h2>{copy.assets.title}</h2>
        <p className={styles.why}>{copy.assets.why}</p>
        {data.assets.length === 0 ? <p>{copy.assets.none}</p> : (
          <table className={styles.table}>
            <thead><tr><th>{copy.assets.description}</th><th>{copy.assets.date}</th><th className={styles.amount}>{copy.assets.cost}</th><th className={styles.amount}>{copy.assets.bookValue}</th></tr></thead>
            <tbody>{data.assets.map((row) => <tr key={row.asset.id}><td>{row.asset.description}</td><td>{date(row.asset.acquiredOn)}</td><td className={styles.amount}>{pounds(row.asset.costPence)}</td><td className={styles.amount}>{pounds(row.bookValuePence)}</td></tr>)}</tbody>
          </table>
        )}
        {data.assets.length > 0 ? <p>{explain("yearend.asset_book_value")}</p> : null}
        <div className={styles.row}>
          <label className={styles.field}>{copy.assets.description}<input value={asset.description} onChange={(event) => setAsset({ ...asset, description: event.target.value })} /></label>
          <label className={styles.field}>{copy.assets.date}<input type="date" value={asset.acquiredOn} onChange={(event) => setAsset({ ...asset, acquiredOn: event.target.value })} /></label>
          <label className={styles.field}>{copy.assets.cost}<input inputMode="decimal" value={asset.cost} onChange={(event) => setAsset({ ...asset, cost: event.target.value })} /></label>
          <label className={styles.field}>{copy.assets.rate}<input inputMode="decimal" value={asset.rate} onChange={(event) => setAsset({ ...asset, rate: event.target.value })} /></label>
          <label className={styles.field}>{copy.assets.private}<input inputMode="decimal" value={asset.privateUse} onChange={(event) => setAsset({ ...asset, privateUse: event.target.value })} /></label>
          <label className={styles.field}><span><input type="checkbox" checked={asset.isCar} onChange={(event) => setAsset({ ...asset, isCar: event.target.checked })} /> {copy.assets.car}</span></label>
          <button className={styles.button} disabled={approved || penceOf(asset.cost) === null || !asset.description || !asset.acquiredOn} onClick={() => void act({ action: "create_asset", asset: { description: asset.description, acquiredOn: asset.acquiredOn, costPence: penceOf(asset.cost), depreciationRatePercent: asset.rate ? Number(asset.rate) : null, privateUsePercent: asset.privateUse ? Number(asset.privateUse) : 0, isCar: asset.isCar } }).then((ok) => ok && setAsset({ description: "", acquiredOn: "", cost: "", rate: "", isCar: false, privateUse: "" }))}>{copy.assets.add}</button>
        </div>
        <h3>{copy.assets.soldTitle}</h3>
        <div className={styles.row}>
          <label className={styles.field}>{copy.assets.choose}
            <select value={sale.assetId} onChange={(event) => setSale({ ...sale, assetId: event.target.value })}>
              <option value="">-</option>
              {data.assets.map((row) => <option key={row.asset.id} value={row.asset.id}>{row.asset.description}</option>)}
            </select>
          </label>
          <label className={styles.field}>{copy.assets.soldDate}<input type="date" value={sale.date} onChange={(event) => setSale({ ...sale, date: event.target.value })} /></label>
          <label className={styles.field}>{copy.assets.soldFor}<input inputMode="decimal" value={sale.proceeds} onChange={(event) => setSale({ ...sale, proceeds: event.target.value })} /></label>
          <button className={`${styles.button} ${styles.buttonQuiet}`} disabled={approved || !sale.assetId || !sale.date || penceOf(sale.proceeds) === null} onClick={() => void act({ action: "dispose_asset", assetId: sale.assetId, date: sale.date, proceedsPence: penceOf(sale.proceeds) })}>{copy.assets.sold}</button>
        </div>
        <div className={styles.row}>
          <button className={`${styles.button} ${styles.buttonQuiet}`} disabled={approved} onClick={() => void act({ action: "depreciation" })}>{copy.assets.depreciation}</button>
          <button className={`${styles.button} ${styles.buttonQuiet}`} disabled={approved} onClick={() => void act({ action: "allowances" })}>{copy.assets.allowances}</button>
          <button className={styles.button} disabled={approved} onClick={() => void act({ action: "confirm_assets" })}>{copy.assets.reviewed}</button>
        </div>
      </section>

      <section className={styles.section}>
        <h2>{copy.prepayments.title}</h2>
        <p className={styles.why}>{copy.prepayments.why}</p>
        {data.apportionments.proposals.length === 0 ? <p>{copy.prepayments.none}</p> : (
          <ul className={styles.checks}>{data.apportionments.proposals.map((proposal) => (
            <li key={proposal.key} className={styles.row}>
              <span>{fill(copy.prepayments.proposal, { description: proposal.description, amount: pounds(proposal.amountPence), kind: copy.prepayments[proposal.kind] })}</span>
              <button className={styles.button} disabled={approved} onClick={() => void act({ action: "confirm_apportionment", key: proposal.key })}>{copy.prepayments.confirm}</button>
            </li>
          ))}</ul>
        )}
        {data.apportionments.suggestions.map((suggestion) => {
          const key = `${suggestion.sourceId}:${suggestion.account}`;
          const value = coverage[key] ?? { from: suggestion.invoiceDate, months: "12" };
          return (
            <div key={key}>
              <p>{fill(copy.prepayments.suggestion, { description: suggestion.description, amount: pounds(suggestion.netPence) })}</p>
              <div className={styles.row}>
                <label className={styles.field}>{copy.prepayments.from}<input type="date" value={value.from} onChange={(event) => setCoverage({ ...coverage, [key]: { ...value, from: event.target.value } })} /></label>
                <label className={styles.field}>{copy.prepayments.months}<input inputMode="numeric" value={value.months} onChange={(event) => setCoverage({ ...coverage, [key]: { ...value, months: event.target.value } })} /></label>
                <button className={`${styles.button} ${styles.buttonQuiet}`} disabled={approved} onClick={() => void act({ action: "coverage", input: { sourceId: suggestion.sourceId, account: suggestion.account, coverFrom: value.from, coverMonths: Number(value.months) } })}>{copy.prepayments.save}</button>
              </div>
            </div>
          );
        })}
      </section>

      <section className={styles.section}>
        <h2>{copy.bridge.title}</h2>
        <p className={styles.why}>{copy.bridge.why}</p>
        <table className={styles.table}><tbody>
          <tr><td>{copy.bridge.profit}</td><td>{explain("yearend.profit")}</td><td className={styles.amount}>{pounds(bridge.accountingProfitPence)}</td></tr>
          {bridge.addBacks.map((line) => <tr key={line.label}><td>{copy.bridge.addBack}: {line.label}</td><td><a href={line.guidanceUrl} target="_blank" rel="noreferrer">{copy.bridge.guidance}</a> {explain("yearend.add_back")}</td><td className={styles.amount}>{pounds(line.pence)}</td></tr>)}
          <tr><td>{copy.bridge.allowances}</td><td>{explain("yearend.allowances")}</td><td className={styles.amount}>-{pounds(bridge.capitalAllowancesPence)}</td></tr>
          <tr><td>{copy.bridge.losses}</td><td>{explain("yearend.losses")}</td><td className={styles.amount}>-{pounds(bridge.lossesBroughtForwardPence)}</td></tr>
          <tr><th>{copy.bridge.taxable}</th><td>{explain("yearend.taxable")}</td><th className={styles.amount}>{pounds(bridge.taxableProfitPence)}</th></tr>
        </tbody></table>
        {bridge.questions.map((question) => (
          <div key={question.key} className={styles.row}>
            <span>{fill(copy.bridge.question, { label: question.label })} ({pounds(question.amountPence)})</span>
            <button className={`${styles.button} ${styles.buttonQuiet}`} disabled={approved} onClick={() => void act({ action: "entertaining", allowable: true })}>{copy.bridge.yes}</button>
            <button className={`${styles.button} ${styles.buttonQuiet}`} disabled={approved} onClick={() => void act({ action: "entertaining", allowable: false })}>{copy.bridge.no}</button>
            {!question.answered ? <span className={styles.why}>{copy.bridge.unanswered}</span> : null}
          </div>
        ))}
      </section>

      <section className={styles.section}>
        <h2>{copy.opening.title}</h2>
        <p className={styles.why}>{copy.opening.why}</p>
        <div className={styles.row}>
          {accounts.map((account) => (
            <label key={account.id} className={styles.field}>{fill(copy.opening.bank, { name: account.name })}
              <input inputMode="decimal" value={opening.banks[account.id] ?? ""} onChange={(event) => setOpening({ ...opening, banks: { ...opening.banks, [account.id]: event.target.value } })} />
            </label>
          ))}
          <label className={styles.field}>{copy.opening.stock}<input inputMode="decimal" value={opening.stock} onChange={(event) => setOpening({ ...opening, stock: event.target.value })} /></label>
        </div>
        <div className={styles.row}>
          <label className={styles.field}>{copy.opening.supplierRef}<input value={opening.ref} onChange={(event) => setOpening({ ...opening, ref: event.target.value })} /></label>
          <label className={styles.field}>{copy.opening.supplierDate}<input type="date" value={opening.date} onChange={(event) => setOpening({ ...opening, date: event.target.value })} /></label>
          <label className={styles.field}>{copy.opening.supplierAmount}<input inputMode="decimal" value={opening.amount} onChange={(event) => setOpening({ ...opening, amount: event.target.value })} /></label>
        </div>
        <div className={styles.row}>
          <button className={styles.button} disabled={approved} onClick={() => {
            const bank = accounts.flatMap((account) => { const pence = penceOf(opening.banks[account.id] ?? ""); return pence === null ? [] : [{ accountId: account.id, pence }]; });
            const amount = penceOf(opening.amount);
            const input = { bank, stockPence: penceOf(opening.stock) ?? 0, unpaidSuppliers: opening.ref && opening.date && amount ? [{ reference: opening.ref, date: opening.date, pence: amount }] : [] };
            void (async () => {
              const response = await fetch(`${api}/year-end/${encodeURIComponent(yearId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "opening_position", input }) });
              if (!response.ok) { setProblem(fill(copy.error, { message: ((await response.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? response.statusText })); return; }
              setSavedOpening(fill(copy.opening.saved, { amount: pounds(((await response.json()) as { capitalPence: number }).capitalPence) }));
              await loadYear(yearId);
            })();
          }}>{copy.opening.save}</button>
          {savedOpening ? <span>{savedOpening}</span> : null}
        </div>
      </section>

      <section className={styles.section}>
        <h2>{copy.approve.title}</h2>
        <p className={styles.why}>{copy.approve.why}</p>
        {openChecks.length > 0 && !approved ? <p className={styles.warning}>{copy.approve.refused}</p> : null}
        <div className={styles.row}><button className={styles.button} disabled={approved} onClick={() => void act({ action: "approve", notes })}>{copy.approve.button}</button></div>
        {approved ? (
          <>
            <h3>{copy.approve.reopenTitle}</h3>
            <p className={styles.why}>{copy.approve.reopenWhy}</p>
            <div className={styles.row}>
              <label className={styles.field}>{copy.approve.reason}<input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
              <button className={`${styles.button} ${styles.buttonQuiet}`} disabled={!reason.trim()} onClick={() => void act({ action: "reopen", reason }).then((ok) => ok && setReason(""))}>{copy.approve.reopen}</button>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
