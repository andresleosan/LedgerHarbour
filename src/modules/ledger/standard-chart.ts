import type { Account, AccountKey, AccountType, ChartReader, TaxTreatment } from "./contract";
import type { GstTreatment } from "../gst/contract";

export const CONTROL = {
  tradeCreditors: "trade_creditors",
  tradeDebtors: "trade_debtors",
  gst: "gst_control",
  cardClearing: "card_clearing",
  wagesPayable: "wages_payable",
  itisPayable: "itis_payable",
  socialSecurityPayable: "social_security_payable",
  ownerCapital: "owner_capital",
  ownerDrawings: "owner_drawings",
  shareCapital: "share_capital",
  reserves: "reserves",
  directorLoan: "director_loan",
  fixedAssets: "fixed_assets",
  accumulatedDepreciation: "accumulated_depreciation",
  accruals: "accruals",
  depositsHeld: "deposits_held",
  prepayments: "prepayments",
  stock: "stock",
  loans: "loans",
  suspense: "suspense",
} as const;

export const SYSTEM = {
  sales: "income.sales",
  salesRefunds: "income.refunds",
  purchases: "cos.purchases",
  openingStock: "cos.opening_stock",
  closingStock: "cos.closing_stock",
  paymentFees: "expense.payment_fees",
  wages: "expense.wages",
  employerContributions: "expense.employer_contributions",
  depreciation: "expense.depreciation",
  badDebts: "expense.bad_debts",
  loanInterest: "expense.loan_interest",
  ownUseGoods: "income.own_use_goods",
} as const;

export function bankAccountKey(moneyAccountId: string): AccountKey {
  return `bank:${moneyAccountId}`;
}

type LegalForm = "sole_trader" | "company" | "partnership";

interface Spec {
  key: AccountKey;
  name: string;
  type: AccountType;
  reportLine: string;
  /** Field of the self-employment section; ignored for companies. */
  field?: number;
  gst?: GstTreatment;
  tax?: TaxTreatment;
  parent?: AccountKey;
  /** Only in the chart of these legal forms; default is all. */
  only?: "owner" | "company";
}

/**
 * Fields 6 to 19 of the self-employment section on the gov.je help page
 * (https://www.gov.je/TaxesMoney/IncomeTax/Individuals/YourTaxReturn/HelpGuides/Pages/SelfEmploymentTaxFormHelp.aspx),
 * read on 2026-12-06 (labels 9 to 19 quoted per box). The page groups boxes 2 to 5 (materials and goods sold) and
 * 6 to 8 (motor expenses) under one heading each, so the split inside those groups follows the paper form's order
 * and is not stated per box online. Box 1 is income, 25 is goods for own use.
 */
const SPECS: Spec[] = [
  { key: SYSTEM.sales, name: "Sales", type: "income", reportLine: "income.turnover", field: 1, gst: "standard" },
  { key: SYSTEM.salesRefunds, name: "Refunds and discounts given", type: "income", reportLine: "income.turnover", field: 1, gst: "standard", parent: SYSTEM.sales },
  { key: "income.other", name: "Other income", type: "income", reportLine: "income.other", field: 1, gst: "standard" },
  { key: SYSTEM.ownUseGoods, name: "Goods taken for own use", type: "income", reportLine: "income.other", field: 25, gst: "outside_scope", only: "owner" },
  { key: SYSTEM.openingStock, name: "Opening stock", type: "cost_of_sales", reportLine: "cost_of_sales.stock", field: 2, gst: "outside_scope" },
  { key: SYSTEM.purchases, name: "Purchases of goods for resale", type: "cost_of_sales", reportLine: "cost_of_sales.purchases", field: 3, gst: "standard" },
  { key: SYSTEM.closingStock, name: "Closing stock", type: "cost_of_sales", reportLine: "cost_of_sales.stock", field: 4, gst: "outside_scope" },

  { key: "expense.motor_fuel", name: "Motor: fuel", type: "expense", reportLine: "expenses.motor", field: 6, gst: "standard" },
  { key: "expense.motor_maintenance", name: "Motor: maintenance", type: "expense", reportLine: "expenses.motor", field: 7, gst: "standard" },
  { key: "expense.motor_insurance", name: "Motor: vehicle insurance", type: "expense", reportLine: "expenses.motor", field: 8, gst: "exempt" },
  { key: "expense.travel", name: "Travel", type: "expense", reportLine: "expenses.travel", field: 9, gst: "standard" },
  { key: SYSTEM.wages, name: "Wages, salaries and subcontractors", type: "expense", reportLine: "expenses.staff", field: 10, gst: "outside_scope" },
  { key: SYSTEM.employerContributions, name: "Employer social security contributions", type: "expense", reportLine: "expenses.staff", field: 11, gst: "outside_scope" },
  { key: "expense.professional_fees", name: "Accountancy, legal and professional fees", type: "expense", reportLine: "expenses.professional", field: 12, gst: "standard" },
  { key: "expense.leases", name: "Lease payments", type: "expense", reportLine: "expenses.leases", field: 13, gst: "standard" },
  { key: "expense.bank_charges", name: "Bank and financial charges", type: "expense", reportLine: "expenses.financial", field: 14, gst: "exempt" },
  { key: "expense.office", name: "Telephone, stationery, postage, cleaning and office costs", type: "expense", reportLine: "expenses.office", field: 15, gst: "standard" },
  { key: "expense.premises", name: "Rent, rates, light, heat, power and business insurance", type: "expense", reportLine: "expenses.premises", field: 16, gst: "standard" },
  { key: "expense.repairs", name: "Repairs and maintenance", type: "expense", reportLine: "expenses.repairs", field: 17, gst: "standard" },
  { key: "expense.plant_loan_interest", name: "Loan interest for plant and machinery", type: "expense", reportLine: "expenses.interest", field: 18, gst: "exempt" },
  { key: "expense.other", name: "Other allowable expenses", type: "expense", reportLine: "expenses.other", field: 19, gst: "standard" },
  // Children inherit the field of their parent, as an account the owner adds does.
  { key: SYSTEM.paymentFees, name: "Card and payment fees", type: "expense", reportLine: "expenses.financial", field: 14, gst: "exempt", parent: "expense.bank_charges" },
  { key: SYSTEM.loanInterest, name: "Loan interest", type: "expense", reportLine: "expenses.interest", field: 18, gst: "exempt", parent: "expense.plant_loan_interest" },
  { key: SYSTEM.badDebts, name: "Bad debts", type: "expense", reportLine: "expenses.other", field: 19, gst: "outside_scope", parent: "expense.other" },
  { key: SYSTEM.depreciation, name: "Depreciation", type: "expense", reportLine: "expenses.depreciation", gst: "outside_scope", tax: "not_allowable" },

  { key: CONTROL.fixedAssets, name: "Fixed assets at cost", type: "asset", reportLine: "assets.fixed", gst: "standard", tax: "capital" },
  { key: CONTROL.accumulatedDepreciation, name: "Accumulated depreciation", type: "asset", reportLine: "assets.fixed", gst: "outside_scope", tax: "capital" },
  { key: CONTROL.stock, name: "Stock", type: "asset", reportLine: "assets.current", gst: "outside_scope" },
  { key: CONTROL.tradeDebtors, name: "Money owed by customers", type: "asset", reportLine: "assets.current", gst: "outside_scope" },
  { key: CONTROL.prepayments, name: "Paid in advance", type: "asset", reportLine: "assets.current", gst: "outside_scope" },
  { key: CONTROL.cardClearing, name: "Card payments awaiting payout", type: "asset", reportLine: "assets.current", gst: "outside_scope" },
  { key: CONTROL.suspense, name: "Not yet sorted", type: "asset", reportLine: "assets.current", gst: "outside_scope" },
  { key: CONTROL.tradeCreditors, name: "Money owed to suppliers", type: "liability", reportLine: "liabilities.current", gst: "outside_scope" },
  { key: CONTROL.gst, name: "GST owed to or by Revenue Jersey", type: "liability", reportLine: "liabilities.current", gst: "outside_scope" },
  { key: CONTROL.wagesPayable, name: "Wages owed", type: "liability", reportLine: "liabilities.current", gst: "outside_scope" },
  { key: CONTROL.itisPayable, name: "Income tax deducted from pay, not yet paid", type: "liability", reportLine: "liabilities.current", gst: "outside_scope" },
  { key: CONTROL.socialSecurityPayable, name: "Contributions not yet paid", type: "liability", reportLine: "liabilities.current", gst: "outside_scope" },
  { key: CONTROL.depositsHeld, name: "Customer deposits held", type: "liability", reportLine: "liabilities.current", gst: "outside_scope" },
  { key: CONTROL.accruals, name: "Costs owed but not yet invoiced", type: "liability", reportLine: "liabilities.current", gst: "outside_scope" },
  { key: CONTROL.loans, name: "Loans", type: "liability", reportLine: "liabilities.long_term", gst: "outside_scope" },
  { key: CONTROL.ownerCapital, name: "Owner's capital", type: "equity", reportLine: "equity.capital", gst: "outside_scope", only: "owner" },
  { key: CONTROL.ownerDrawings, name: "Owner's drawings", type: "equity", reportLine: "equity.drawings", gst: "outside_scope", only: "owner" },
  { key: CONTROL.shareCapital, name: "Share capital", type: "equity", reportLine: "equity.capital", gst: "outside_scope", only: "company" },
  { key: CONTROL.reserves, name: "Reserves", type: "equity", reportLine: "equity.reserves", gst: "outside_scope", only: "company" },
  { key: CONTROL.directorLoan, name: "Director's loan", type: "liability", reportLine: "liabilities.long_term", gst: "outside_scope", only: "company" },
];

export function standardChart(legalForm: LegalForm): Account[] {
  const company = legalForm === "company";
  return SPECS
    .filter((spec) => !spec.only || (spec.only === "company") === company)
    .map((spec) => ({
      key: spec.key,
      name: spec.name,
      type: spec.type,
      reportLine: spec.reportLine,
      selfEmploymentField: company ? null : spec.field ?? null,
      defaultGstTreatment: spec.gst ?? "standard",
      taxTreatment: spec.tax ?? "allowable",
      parentKey: spec.parent ?? null,
    }));
}

/**
 * A chart reader that offers the sole-trader standard chart to every business and maps no headings.
 * Task 2 replaces it with the stored chart and the template mapping.
 */
export function createStandardChartReader(legalForm: LegalForm = "sole_trader"): ChartReader {
  return {
    listAccounts: async () => standardChart(legalForm),
    accountForHeading: async () => null,
  };
}
