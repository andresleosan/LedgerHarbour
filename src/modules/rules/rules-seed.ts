import type { Rule } from "./rules";

/**
 * The rule register seed (spec, "Rule register seed"), read on 2026-12-06 unless a row says otherwise. Money values are
 * pounds with two decimals, ratios are "numerator/denominator", the rest is text.
 * `startVerified: false` marks a row the source calls "current": its real start date is unknown.
 * Rows marked (dagger) in the spec conflict between official pages or wait for the 2027 Budget. They were re-read on
 * 2026-12-11 (LH-068, notes on each row); what waits for the 2027 Budget is LH-069.
 */
const READ_ON = "2026-12-06";
const CURRENT = "2026-01-01";

const GST = "https://www.gov.je/TaxesMoney/GST/Businesses/SubmittingReturn/Pages/Return.aspx";
const GST_QUICK = "https://www.gov.je/TaxesMoney/GST/GSTCustomers/Pages/GSTQuickGuide.aspx";
const GST_REGISTER = "https://www.gov.je/TaxesMoney/GST/Businesses/Registration/Pages/ShouldIBe.aspx";
const GST_CASH = "https://www.gov.je/TaxesMoney/GST/Businesses/SmallBusiness/Pages/CashAccounting.aspx";
const GST_ANNUAL = "https://www.gov.je/TaxesMoney/GST/Businesses/SmallBusiness/Pages/AnnualAccounting.aspx";
const GST_RETAIL = "https://www.gov.je/TaxesMoney/GST/Businesses/Industry/Pages/RetailsBusinesses.aspx";
const GST_PARTIAL = "https://www.gov.je/TaxesMoney/GST/Businesses/Introduction/pages/partialexemptions.aspx";
const GST_RECORDS = "https://www.gov.je/TaxesMoney/GST/Businesses/SubmittingReturn/Pages/KeepingBooksRecords.aspx";
const TAX = "https://www.gov.je/TaxesMoney/IncomeTax/Individuals/YourTaxReturn/Pages/PersonalLateFilingFee.aspx";
const TAX_SELF = "https://www.gov.je/TaxesMoney/IncomeTax/BusinessesSelfEmployed/Pages/SelfEmployed.aspx";
const TAX_COMPANIES = "https://www.gov.je/TaxesMoney/IncomeTax/Companies/CompanyTaxGuidance/Pages/CorporateTaxReturnGuidanceNotesIntroduction.aspx";
const TAX_ALLOWANCES = "https://www.gov.je/TaxesMoney/IncomeTax/BusinessesSelfEmployed/CapitalAllowances/Pages/CapitalAllowancesGuide.aspx";
const TAX_EMPLOYERS = "https://www.gov.je/TaxesMoney/IncomeTax/Employers/Returns/Pages/CompletingCombinedEmployerReturn.aspx";
const TAX_BIK = "https://www.gov.je/TaxesMoney/IncomeTax/Employers/Returns/Pages/BenefitsInKind.aspx";
const CONTRIBUTION_TABLES = "https://www.gov.je/Working/Contributions/Employers/Pages/Tables.aspx";
const CONTRIBUTION_CLASS2 = "https://www.gov.je/Working/Contributions/Payments/Pages/Class2ContributionsStatement.aspx";
const CONTRIBUTION_LEVELS = "https://www.gov.je/Benefits/LongTermCareScheme/Pages/Funding.aspx";
const MINIMUM_WAGE = "https://www.gov.je/Working/EmploymentRelations/Pages/MinimumWage.aspx";
const MINIMUM_WAGE_2025 = "https://www.gov.je/News/2024/Pages/FirstStepToLivingWageIsAnnounced.aspx";
const ANNUAL_CONFIRMATION = "https://www.jerseyfsc.org/registry/annual-confirmation/";
const COMPANY_RECORDS = "https://www.jerseyfsc.org/registry/";

function row(name: string, value: string, sourceUrl: string, validFrom = CURRENT, startVerified = false, readOn = READ_ON): Rule {
  return { name, value, validFrom, startVerified, sourceUrl, readOn };
}

export const RULES_SEED: readonly Rule[] = [
  // GST
  row("gst.standard_rate", "5/100", GST_QUICK),
  row("gst.registration_threshold", "300000.00", GST_REGISTER), // dagger: "exceeded" in the Law, "or more" in guidance (still so on 2026-12-11); the watch warns at the limit itself
  row("gst.return_due", "last day of the month after the period; 30 days after the period end when it does not end at a month end", GST),
  row("gst.cash_accounting_limit", "1250000.00", GST_CASH),
  row("gst.cash_accounting_exit_limit", "1500000.00", GST_CASH), // 2026-12-11: join at 1,250,000 or less, stay until over 1,500,000 in any 12 months
  row("gst.annual_accounting_limit", "500000.00", GST_ANNUAL),
  row("gst.annual_accounting_exit_limit", "600000.00", GST_ANNUAL),
  row("gst.annual_return_due", "01-31", GST_ANNUAL),
  row("gst.annual_interim_payment_due", "07-31", GST_ANNUAL),
  row("gst.retail_scheme_fraction", "5/105", GST_RETAIL),
  row("gst.simplified_invoice_limit", "250.00", GST_RECORDS),
  row("gst.error_limit_quarterly", "250.00", GST),
  row("gst.error_limit_monthly", "83.00", GST),
  row("gst.bad_debt_relief_months", "6", GST),
  row("gst.input_reversal_months", "6", GST),
  row("gst.late_return_penalty", "100.00", GST),
  row("gst.late_return_monthly_penalty", "100.00", GST),
  row("gst.late_payment_penalty", "10/100", GST),
  row("gst.partial_exemption_simple_test", "5/100", GST_PARTIAL), // test A: exempt supplies of the last 12 months not over 5% of total sales
  // Income tax
  row("tax.personal_return_paper_due", "05-31", TAX),
  row("tax.personal_return_online_due", "07-31", TAX),
  row("tax.self_employed_payment_dates", "11-30 in the year; 05-31 after; balance 11-30 after", TAX_SELF),
  row("tax.corporate_return_due", "11-30 after the year of assessment", TAX_COMPANIES),
  row("tax.corporate_return_late_penalty", "300.00", TAX_COMPANIES),
  row("tax.corporate_return_late_monthly_penalty", "100.00", TAX_COMPANIES),
  row("tax.company_standard_rate", "0/100", TAX_COMPANIES),
  row("tax.company_financial_services_rate", "10/100", TAX_COMPANIES),
  row("tax.company_utilities_rate", "20/100", TAX_COMPANIES),
  row("tax.large_retailer_turnover", "2000000.00", TAX_COMPANIES),
  row("tax.capital_allowance_rate", "25/100", TAX_ALLOWANCES),
  row("tax.car_cost_cap", "22000.00", TAX_ALLOWANCES),
  row("tax.shareholder_reporting_threshold", "2/100", TAX_COMPANIES), // dagger: 5% proposed in the 2027 Budget (LH-069); the cited page did not state it on 2026-12-11
  row("tax.accountant_guidance_turnover", "100000.00", TAX_SELF),
  // Contributions
  row("contributions.class1_primary_rate", "6/100", CONTRIBUTION_TABLES),
  row("contributions.class1_secondary_rate", "65/1000", CONTRIBUTION_TABLES),
  row("contributions.upper_band_rate", "25/1000", CONTRIBUTION_TABLES),
  row("contributions.standard_limit_monthly", "6062.00", CONTRIBUTION_TABLES, "2026-01-01", true),
  row("contributions.standard_limit_monthly", "6312.00", CONTRIBUTION_TABLES, "2027-01-01", true),
  row("contributions.upper_limit_monthly", "27632.00", CONTRIBUTION_TABLES, "2026-01-01", true),
  row("contributions.upper_limit_monthly", "28766.00", CONTRIBUTION_TABLES, "2027-01-01", true),
  row("contributions.minimum_earnings_monthly", "618.00", CONTRIBUTION_TABLES, "2026-01-01", true),
  row("contributions.minimum_earnings_monthly", "647.00", CONTRIBUTION_TABLES, "2027-01-01", true),
  row("contributions.class2_standard_rate", "125/1000", CONTRIBUTION_CLASS2),
  row("contributions.class2_upper_rate", "25/1000", CONTRIBUTION_CLASS2),
  row("contributions.class2_deductible_share", "52/100", CONTRIBUTION_CLASS2), // plan figure (FIL-3), not read from a page in Task 0
  row("contributions.director_control_share", "50/100", CONTRIBUTION_CLASS2), // 50% or more of the shares is substantial control: Class 2, not Class 1
  row("contributions.class2_due_day", "15", CONTRIBUTION_CLASS2),
  row("contributions.long_term_care_rate", "15/1000", CONTRIBUTION_LEVELS), // dagger: on 2026-12-11 the page gives up to 1.5%, marginal 1.95%; the 2027 change is LH-069
  // Employer
  row("employer.return_due_days", "15", TAX_EMPLOYERS),
  row("employer.late_return_penalty", "100.00", TAX_EMPLOYERS),
  row("employer.default_itis_rate", "22/100", TAX_EMPLOYERS),
  row("employer.benefits_in_kind_due", "01-15", TAX_BIK),
  row("employer.minimum_wage_hourly", "13.00", MINIMUM_WAGE_2025, "2025-04-01", true, "2026-12-11"), // in force for January to March 2026
  row("employer.minimum_wage_hourly", "13.59", MINIMUM_WAGE, "2026-04-01", true),
  row("employer.minimum_wage_hourly", "13.97", MINIMUM_WAGE, "2027-04-01", true),
  row("manpower.no_employees_return_dates", "01-31; 07-31", TAX_EMPLOYERS),
  // Company
  row("company.accounts_months_after_period_end", "10", COMPANY_RECORDS),
  row("company.period_max_months", "18", COMPANY_RECORDS),
  row("company.annual_confirmation_window", "01-01 to end of February", ANNUAL_CONFIRMATION),
  row("company.annual_confirmation_fee", "220.00", ANNUAL_CONFIRMATION, "2026-01-01", true),
  row("company.annual_confirmation_fee", "222.00", ANNUAL_CONFIRMATION, "2027-01-01", true),
  // Records
  row("records.company_years", "10", COMPANY_RECORDS),
  row("records.gst_years", "6", GST_RECORDS),
  row("records.app_years", "10", COMPANY_RECORDS),
  // Plan decision: PRO-5 says "approach" and gives no figure
  row("watch.warning_ratio", "90/100", GST_REGISTER),
];
