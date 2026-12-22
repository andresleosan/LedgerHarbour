import { randomUUID } from "node:crypto";

import { STANDARD_HEADING_POSITION, isStandardHeading, type AccountHeading, type HeadingGroup } from "../accounting/heading-service";
import type { SupportedLocale } from "../../i18n/config";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { BANK_PREFIX, standardAccount, type StoredAccount } from "./account-seed";
import { addAccount, chartOf } from "./chart-service";
import type { AccountType } from "./contract";
import { LedgerServiceError, requireLedgerCapability } from "./ledger-access";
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

/** Where a category the owner adds from an invoice goes in their chart until they say otherwise. */
const NEW_CATEGORY_PARENT = "expense.other";
/** A spare column of the workbook: a number or a bare code nobody has named yet. */
const isSpare = (heading: AccountHeading) => !isStandardHeading(heading) && heading.group === "expenses" && !heading.isActive && heading.blockedReason === null
  && heading.displayName === heading.templateValue.trim() && /^\d{0,3}[a-z]?$/i.test(heading.displayName);

/**
 * «Add category» while filing an invoice: an expense category with the owner's own name, ready to choose. One with that name
 * already is given back. A business with a workbook names one of its spare columns, because its export takes no other
 * category (NOT_FOUND when none is left); any other business gets one under "other expenses".
 */
export async function addExpenseCategory(businessId: BusinessId, name: unknown, locale: SupportedLocale, actor: OnboardingActor, deps?: LedgerDeps): Promise<AccountHeading> {
  const d = deps ?? (await runtimeLedgerDeps());
  const actorId = await requireLedgerCapability(businessId, actor, d.tenancy, "edit_finance");
  const clean = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  if (!clean || clean.length > 100) throw new LedgerServiceError("INVALID_REQUEST");
  await ensureStandardHeadings(businessId, locale, actor, d);
  const headings = await d.headings.listByBusinessId(businessId);
  const same = headings.find((heading) => heading.isActive && heading.blockedReason === null && heading.displayName.trim().toLowerCase() === clean.toLowerCase());
  if (same) return same;
  if (headings.some((heading) => !isStandardHeading(heading))) {
    const saved = await d.headings.transaction(async () => {
      const spare = (await d.headings.listByBusinessId(businessId)).find(isSpare);
      if (!spare) throw new LedgerServiceError("NOT_FOUND");
      return d.headings.update({ ...spare, displayName: clean, isActive: true, updatedAt: new Date().toISOString() }, businessId);
    });
    if (!(await d.repository.listHeadingMap(businessId)).has(saved.id)) await d.repository.setHeadingAccount(businessId, saved.id, NEW_CATEGORY_PARENT);
    await d.tenancy.appendAuditEvent({ businessId, actorId, type: "account_heading_activated", entityId: saved.id });
    return saved;
  }
  const account = await addAccount(businessId, { name: clean, parentKey: NEW_CATEGORY_PARENT }, actor, d);
  const created = (await d.headings.listByBusinessId(businessId)).find((heading) => isStandardHeading(heading) && heading.templateValue === account.key);
  if (!created) throw new LedgerServiceError("NOT_FOUND");
  return created;
}
