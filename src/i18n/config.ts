import enMessages from "./messages/en.json";
import esMessages from "./messages/es.json";
import enProfile from "./messages/en/profile.json";
import enLedger from "./messages/en/ledger.json";
import enPurchases from "./messages/en/purchases.json";
import enBank from "./messages/en/bank.json";
import enSales from "./messages/en/sales.json";
import enGst from "./messages/en/gst.json";
import enYearend from "./messages/en/yearend.json";
import enReports from "./messages/en/reports.json";
import enPayroll from "./messages/en/payroll.json";
import enFilings from "./messages/en/filings.json";
import enExperience from "./messages/en/experience.json";
import enUi from "./messages/en/ui.json";
import esUi from "./messages/es/ui.json";
import esProfile from "./messages/es/profile.json";
import esLedger from "./messages/es/ledger.json";
import esPurchases from "./messages/es/purchases.json";
import esBank from "./messages/es/bank.json";
import esSales from "./messages/es/sales.json";
import esGst from "./messages/es/gst.json";
import esYearend from "./messages/es/yearend.json";
import esReports from "./messages/es/reports.json";
import esPayroll from "./messages/es/payroll.json";
import esFilings from "./messages/es/filings.json";
import esExperience from "./messages/es/experience.json";
import enCapture from "./messages/en/capture.json";
import esCapture from "./messages/es/capture.json";
import enSetup from "./messages/en/setup.json";
import esSetup from "./messages/es/setup.json";

export type SupportedLocale = "en" | "es";

export const supportedLocales = ["en", "es"] as const satisfies readonly SupportedLocale[];
export const defaultLocale: SupportedLocale = "en";

/** The two base files, with one namespace per self-service workstream merged over them (named as its slug). */
export const messages = {
  en: {
    ...enMessages,
    profile: enProfile,
    ledger: enLedger,
    purchases: enPurchases,
    bank: enBank,
    sales: enSales,
    gst: enGst,
    yearend: enYearend,
    reports: enReports,
    payroll: enPayroll,
    filings: enFilings,
    experience: enExperience,
    ui: enUi,
    capture: enCapture,
    setup: enSetup,
  },
  es: {
    ...esMessages,
    profile: esProfile,
    ledger: esLedger,
    purchases: esPurchases,
    bank: esBank,
    sales: esSales,
    gst: esGst,
    yearend: esYearend,
    reports: esReports,
    payroll: esPayroll,
    filings: esFilings,
    experience: esExperience,
    ui: esUi,
    capture: esCapture,
    setup: esSetup,
  },
} as const;

export type AuthMessages = typeof enMessages;
export { enMessages, esMessages };
