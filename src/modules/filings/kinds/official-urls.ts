/** Where each return is filed. Links only: the app never signs in to them or sends anything (SEC-2). */
export const OFFICIAL_URLS = {
  /** The online GST return. */
  gstReturn: "https://empret.jsytax.je/gstsecure/its_gstwebret.aspx",
  selfEmployed: "https://www.gov.je/TaxesMoney/IncomeTax/BusinessesSelfEmployed/Pages/SelfEmployed.aspx",
  selfEmploymentFormHelp: "https://www.gov.je/TaxesMoney/IncomeTax/Individuals/YourTaxReturn/HelpGuides/Pages/SelfEmploymentTaxFormHelp.aspx",
  companyReturn: "https://www.gov.je/TaxesMoney/IncomeTax/Companies/CompanyTaxGuidance/Pages/CorporateTaxReturnGuidanceNotesIntroduction.aspx",
  employerReturn: "https://www.gov.je/TaxesMoney/IncomeTax/Employers/Returns/Pages/CompletingCombinedEmployerReturn.aspx",
  /** The no-employees (manpower) return is described on the employers' returns page, the source of its rule row. */
  manpowerReturn: "https://www.gov.je/TaxesMoney/IncomeTax/Employers/Returns/Pages/CompletingCombinedEmployerReturn.aspx",
  benefitsInKind: "https://www.gov.je/TaxesMoney/IncomeTax/Employers/Returns/Pages/BenefitsInKind.aspx",
  registry: "https://www.jerseyfsc.org/registry/",
  annualConfirmation: "https://www.jerseyfsc.org/registry/annual-confirmation/",
} as const;
