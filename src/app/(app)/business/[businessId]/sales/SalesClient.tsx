"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import type { InvoiceView } from "@/modules/sales/invoices";
import { Notice, PageHeader, Tabs } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";
import type { ViewerAccess } from "./access-rules";
import { InvoicesSection } from "./InvoicesSection";
import { PayoutsSection } from "./PayoutsSection";
import { callApi } from "./sales-api";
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
  const tab: Tab = TABS.find((key) => key === requested) ?? "invoices";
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

  const changeTab = (next: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === "invoices") params.delete("tab"); else params.set("tab", next);
    router.replace(withLocale(pathname, params, locale), { scroll: false });
  };

  const shared = { copy, locale, businessId, canEdit, onForbidden: () => setForbidden(true) };

  return (
    <div className={compact.page}>
      <PageHeader title={copy.title} />
      {!canEdit && <Notice tone="info">{copy.readOnly}</Notice>}
      <Tabs label={copy.tabsLabel} tabs={TABS.map((key) => ({ id: key, label: copy.tabs[key] }))} value={tab} onChange={changeTab} />
      <div role="tabpanel" id="sales-panel" aria-labelledby={`tab-${tab}`} tabIndex={0} className={styles.panel}>
        {tab === "invoices" && <InvoicesSection {...shared} invoices={invoices} loaded={loaded} loadFailed={loadFailed} onRetry={() => void loadInvoices()} hrefFor={hrefFor} onChanged={loadInvoices} />}
        {tab === "takings" && <TakingsSection {...shared} />}
        {tab === "payouts" && <PayoutsSection {...shared} />}
        {tab === "writtenOff" && <WrittenOffSection copy={copy} locale={locale} businessId={businessId} invoices={invoices} loaded={loaded} loadFailed={loadFailed} onRetry={() => void loadInvoices()} hrefFor={hrefFor} />}
      </div>
    </div>
  );
}
