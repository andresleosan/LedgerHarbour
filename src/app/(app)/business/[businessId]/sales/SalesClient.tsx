"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import type { InvoiceView } from "@/modules/sales/invoices";
import { LoadingState, Notice, PageHeader, readDraft, Tabs } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { ViewerAccess } from "./access-rules";
import { InvoicesSection } from "./InvoicesSection";
import { PayoutsSection } from "./PayoutsSection";
import { callApi, type Taking } from "./sales-api";
import styles from "./sales.module.css";
import { TakingsSection } from "./TakingsSection";
import { WrittenOffSection } from "./WrittenOffSection";

const TABS = ["invoices", "takings", "payouts", "writtenOff"] as const;
type Tab = (typeof TABS)[number];

export function SalesClient({ businessId, access }: { businessId: string; access: ViewerAccess }) {
  const { locale, hrefFor, searchParams } = useUrlLocale();
  const router = useRouter();
  const pathname = usePathname();
  const copy = messages[locale].sales;
  const requested = searchParams.get("tab");
  /** Where the page opens when the address does not say: decided once, when it is known what there is. */
  const [home, setHome] = useState<Tab | null>(null);
  const tab = TABS.find((key) => key === requested) ?? home;
  const [invoices, setInvoices] = useState<InvoiceView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  // The page starts from the role the server read; a 403 on a write (a role changed while the page was open) switches it to read-only.
  const [forbidden, setForbidden] = useState(false);
  const canEdit = access.canEdit && !forbidden;

  /** `quiet`: a look after a failed save, whose own message is already on screen. */
  const loadInvoices = async (quiet = false) => {
    const result = await callApi<InvoiceView[]>(`/api/businesses/${businessId}/sales/invoices`);
    if (result.ok) setInvoices(result.data);
    if (quiet && !result.ok) return;
    setLoadFailed(!result.ok);
    setLoaded((current) => current || result.ok);
  };

  useEffect(() => { void loadInvoices(); }, [businessId]);

  // A shop that only records its takings opens on them; anybody else, on the invoices.
  useEffect(() => {
    if (tab || !(loaded || loadFailed)) return undefined;
    if (loadFailed || invoices.length > 0 || readDraft(`sales-invoice:${businessId}`)) { setHome("invoices"); return undefined; }
    let current = true;
    void callApi<Taking[]>(`/api/businesses/${businessId}/sales/takings`).then((result) => {
      if (current) setHome(result.ok && result.data.some((taking) => !taking.voidedAt) ? "takings" : "invoices");
    });
    return () => { current = false; };
  }, [tab, loaded, loadFailed, invoices, businessId]);

  const changeTab = (next: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", next);
    params.delete("q");
    router.replace(withLocale(pathname, params, locale), { scroll: false });
  };

  const shared = { copy, locale, businessId, canEdit, onForbidden: () => setForbidden(true) };

  const tabs = TABS.filter((key) => key !== "writtenOff" || requested === "writtenOff" || invoices.some((invoice) => invoice.writtenOffOn));

  return (
    <div className="lh-page">
      <PageHeader title={copy.title} />
      {!canEdit && <Notice tone="info">{copy.readOnly}</Notice>}
      <Tabs label={copy.tabsLabel} tabs={tabs.map((key) => ({ id: key, label: copy.tabs[key] }))} value={tab ?? "invoices"} onChange={changeTab} />
      <div role="tabpanel" id="sales-panel" aria-labelledby={`tab-${tab ?? "invoices"}`} tabIndex={0} className={styles.panel}>
        {tab === null && <LoadingState label={copy.loading} />}
        {tab === "invoices" && <InvoicesSection {...shared} invoices={invoices} loaded={loaded} loadFailed={loadFailed} onRetry={() => void loadInvoices()} hrefFor={hrefFor} onChanged={loadInvoices} />}
        {tab === "takings" && <TakingsSection {...shared} owed={invoices.some((invoice) => invoice.outstandingPence > 0)} />}
        {tab === "payouts" && <PayoutsSection {...shared} />}
        {tab === "writtenOff" && <WrittenOffSection copy={copy} locale={locale} businessId={businessId} invoices={invoices} loaded={loaded} loadFailed={loadFailed} onRetry={() => void loadInvoices()} hrefFor={hrefFor} />}
      </div>
    </div>
  );
}
