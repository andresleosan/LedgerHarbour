"use client";

import { useState } from "react";

import { messages } from "@/i18n/config";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import type { Reconciliation } from "@/modules/bank/statement-periods";
import { ErrorState, LoadingState, Notice, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "../_money/money.module.css";
import { CashSection } from "./CashSection";
import { GapsSection } from "./GapsSection";
import { LoansSection } from "./LoansSection";
import { OwnerSection } from "./OwnerSection";
import { RulesSection } from "./RulesSection";
import { StatementsSection } from "./StatementsSection";
import { useLoad, type Ctx } from "./bank-shared";

export function BankClient({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].bank;
  const api = `/api/businesses/${businessId}`;
  const [forbidden, setForbidden] = useState(false);
  const editable = canEdit && !forbidden;
  const ctx: Ctx = { api, businessId, copy, locale, canEdit: editable, hrefFor, onForbidden: () => setForbidden(true) };
  const accounts = useLoad<MoneyAccountWithOpening[]>(`${api}/money-accounts`);
  const periods = useLoad<Reconciliation[]>(`${api}/bank/periods`);

  const bankAccounts = (accounts.data ?? []).filter((account) => account.kind === "bank");
  const cashAccounts = (accounts.data ?? []).filter((account) => account.kind === "cash" && account.isActive);

  return (
    <div className={styles.page}>
      <PageHeader title={copy.page.title} description={copy.page.description} />
      {editable ? null : <Notice tone="info">{copy.page.readOnly}</Notice>}
      {accounts.data === null ? (
        accounts.failed
          ? <ErrorState title={copy.page.loadErrorTitle} body={copy.page.loadError} retry={{ label: copy.page.retry, onClick: accounts.reload }} />
          : <LoadingState label={copy.page.loading} rows={4} />
      ) : (
        <>
          <StatementsSection ctx={ctx} bankAccounts={bankAccounts} periods={periods} onChanged={periods.reload} />
          {bankAccounts.length > 0 ? <GapsSection ctx={ctx} bankAccounts={bankAccounts} onChanged={periods.reload} /> : null}
          <CashSection ctx={ctx} cashAccounts={cashAccounts} />
          <LoansSection ctx={ctx} bankAccountCount={bankAccounts.length} />
          <RulesSection ctx={ctx} />
          <OwnerSection ctx={ctx} />
        </>
      )}
    </div>
  );
}
