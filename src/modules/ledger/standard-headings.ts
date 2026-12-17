import { randomUUID } from "node:crypto";

import { STANDARD_HEADING_POSITION, isStandardHeading, type HeadingGroup } from "../accounting/heading-service";
import type { SupportedLocale } from "../../i18n/config";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { BANK_PREFIX, standardAccount, type StoredAccount } from "./account-seed";
import { chartOf } from "./chart-service";
import type { AccountType } from "./contract";
import { requireLedgerCapability } from "./ledger-access";
import { runtimeLedgerDeps, type LedgerDeps } from "./ledger-deps";

/** Posted by the year-end close or for goods taken for own use, never chosen for a payment. */
const NOT_CATEGORIES = new Set(["cos.opening_stock", "cos.closing_stock", "expense.depreciation", "expense.bad_debts", "income.own_use_goods"]);
const GROUP: Partial<Record<AccountType, HeadingGroup>> = { income: "income", cost_of_sales: "cost_of_sales", expense: "expenses" };
const SPANISH: Record<string, string> = {
  "income.sales": "Ventas",
  "income.refunds": "Devoluciones y descuentos a clientes",
  "income.other": "Otros ingresos",
  "cos.purchases": "Compras de mercancía para revender",
  "expense.motor_fuel": "Vehículo: combustible",
  "expense.motor_maintenance": "Vehículo: mantenimiento",
  "expense.motor_insurance": "Vehículo: seguro",
  "expense.travel": "Viajes",
  "expense.wages": "Sueldos, salarios y subcontratistas",
  "expense.employer_contributions": "Cotizaciones de la empresa a la seguridad social",
  "expense.professional_fees": "Contabilidad, abogados y otros profesionales",
  "expense.leases": "Pagos de arrendamientos",
  "expense.bank_charges": "Comisiones y gastos del banco",
  "expense.office": "Teléfono, papelería, correo, limpieza y oficina",
  "expense.premises": "Alquiler, impuestos del local, luz, calefacción y seguro del negocio",
  "expense.repairs": "Reparaciones y mantenimiento",
  "expense.plant_loan_interest": "Intereses de préstamos de maquinaria",
  "expense.other": "Otros gastos deducibles",
  "expense.payment_fees": "Comisiones de tarjetas y cobros",
  "expense.loan_interest": "Intereses de préstamos",
};

/** An account the owner renamed or added keeps its own name; a standard one is named in the caller's language. */
function nameOf(account: StoredAccount, locale: SupportedLocale): string {
  if (locale !== "es" || standardAccount(account.key)?.name !== account.name) return account.name;
  return SPANISH[account.key] ?? account.name;
}

/**
 * Gives a business with no heading at all (no workbook) the categories of its own chart: one active heading per
 * income, cost of sales and expense account, mapped to that account. Does nothing to a business that has headings,
 * except map a standard category left unmapped.
 */
export async function ensureStandardHeadings(businessId: BusinessId, locale: SupportedLocale, actor: OnboardingActor, deps?: LedgerDeps): Promise<{ created: number }> {
  const d = deps ?? (await runtimeLedgerDeps());
  const actorId = await requireLedgerCapability(businessId, actor, d.tenancy, "edit_finance");
  let created = 0;
  if ((await d.headings.listByBusinessId(businessId)).length === 0) {
    const chart = await chartOf(d, businessId);
    const byKey = new Map(chart.map((account) => [account.key, account]));
    // An account of the owner's own under one of those is not a category either, as when it is added later (addAccount).
    const notCategory = (account: StoredAccount | undefined): boolean => account !== undefined && (NOT_CATEGORIES.has(account.key) || notCategory(byKey.get(account.parentKey ?? "")));
    const accounts = chart.filter((account) => account.isActive && !account.key.startsWith(BANK_PREFIX) && GROUP[account.type] && !notCategory(account));
    const now = new Date().toISOString();
    try {
      await d.headings.transaction(async () => {
        if ((await d.headings.listByBusinessId(businessId)).length) return;
        for (const [index, account] of accounts.entries()) {
          await d.headings.create({
            id: randomUUID(), businessId, position: STANDARD_HEADING_POSITION + index, templateValue: account.key, valueType: "number",
            group: GROUP[account.type]!, sortOrder: index + 1, displayName: nameOf(account, locale), isActive: true, blockedReason: null, createdAt: now, updatedAt: now,
          });
        }
        created = accounts.length;
      });
    } catch (error) {
      // A request at the same moment won the unique position: what it made is the set.
      if (!(await d.headings.listByBusinessId(businessId)).some(isStandardHeading)) throw error;
      created = 0;
    }
  }
  const map = await d.repository.listHeadingMap(businessId);
  for (const heading of (await d.headings.listByBusinessId(businessId)).filter(isStandardHeading)) {
    if (!map.has(heading.id)) await d.repository.setHeadingAccount(businessId, heading.id, heading.templateValue);
  }
  if (created) await d.tenancy.appendAuditEvent({ businessId, actorId, type: "standard_headings_created", entityId: businessId, metadata: { created } });
  return { created };
}
