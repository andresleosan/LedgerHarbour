"use client";

import Link from "next/link";
import { use, useEffect, useRef, useState, type KeyboardEvent } from "react";

import { messages } from "@/i18n/config";
import type { InvoiceView } from "@/modules/sales/invoices";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { InvoicesSection } from "./InvoicesSection";
import { PayoutsSection } from "./PayoutsSection";
import { callApi } from "./sales-api";
import styles from "./sales.module.css";
import { TakingsSection } from "./TakingsSection";
import { WrittenOffSection } from "./WrittenOffSection";

const TABS = ["invoices", "takings", "payouts", "writtenOff"] as const;
type Tab = (typeof TABS)[number];

export default function SalesPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].sales;
  const [tab, setTab] = useState<Tab>("invoices");
  const [invoices, setInvoices] = useState<InvoiceView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ invoices: null, takings: null, payouts: null, writtenOff: null });

  const loadInvoices = async () => {
    const result = await callApi<InvoiceView[]>(`/api/businesses/${businessId}/sales/invoices`);
    if (!result.ok) { setLoadError(true); return; }
    setInvoices(result.data);
    setLoadError(false);
    setLoaded(true);
  };

  useEffect(() => { void loadInvoices(); }, [businessId]);

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const target = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : (index + step + TABS.length) % TABS.length;
    if (step === 0 && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    setTab(TABS[target]);
    tabRefs.current[TABS[target]]?.focus();
  };

  const shared = { copy, locale, businessId, readOnly, onForbidden: () => setReadOnly(true) };
  const link = (path: string) => hrefFor(path);

  return (
    <main className="operational-page settings-page">
      <div className="page-shell invoice-shell money-shell">
        <Link className="page-back" href={hrefFor(`/business/${businessId}`)}>{copy.brand} / {copy.title}</Link>
        <section className="page-card" aria-labelledby="sales-title">
          <p className="page-eyebrow">{copy.eyebrow}</p>
          <h1 className="page-title" id="sales-title">{copy.title}</h1>
          <p className="page-description">{copy.description}</p>
          {readOnly && <p className="page-empty" role="status">{copy.readOnly}</p>}
          {loadError && <p className="page-error" role="alert">{copy.loadError}</p>}
          {!loaded && !loadError && <p className="page-empty" role="status">{copy.loading}</p>}
          <div className={styles.tabs} role="tablist" aria-label={copy.tabsLabel}>
            {TABS.map((key, index) => (
              <button
                key={key}
                ref={(element) => { tabRefs.current[key] = element; }}
                className={styles.tab}
                type="button"
                role="tab"
                id={`sales-tab-${key}`}
                aria-selected={tab === key}
                aria-controls={`sales-panel-${key}`}
                tabIndex={tab === key ? 0 : -1}
                onClick={() => setTab(key)}
                onKeyDown={(event) => onTabKey(event, index)}
              >
                {copy.tabs[key]}
              </button>
            ))}
          </div>
        </section>

        <div className={styles.panel} role="tabpanel" id={`sales-panel-${tab}`} aria-labelledby={`sales-tab-${tab}`}>
          {tab === "invoices" && loaded && <InvoicesSection {...shared} invoices={invoices} hrefFor={link} onChanged={loadInvoices} />}
          {tab === "takings" && <TakingsSection {...shared} hrefFor={link} />}
          {tab === "payouts" && <PayoutsSection {...shared} />}
          {tab === "writtenOff" && loaded && <WrittenOffSection copy={copy} locale={locale} businessId={businessId} invoices={invoices} hrefFor={link} />}
        </div>
      </div>
    </main>
  );
}
