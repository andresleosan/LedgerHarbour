import { messages, type SupportedLocale } from "../../../i18n/config";
import { ButtonLink } from "../../../ui/primitives/Button";
import { OFFICIAL_URLS } from "../../filings/kinds/official-urls";
import type { ObligationKind } from "../../profile/obligations";
import styles from "./home.module.css";

/** Where each deadline is dealt with. The two renewals have no page of their own. */
const PAGES: Partial<Record<ObligationKind, string>> = {
  personal_return: OFFICIAL_URLS.selfEmploymentFormHelp,
  personal_tax_payment: OFFICIAL_URLS.selfEmployed,
  class2_contribution: "https://www.gov.je/Working/Contributions/Payments/Pages/Class2ContributionsStatement.aspx",
  manpower_return: "https://www.gov.je/Working/Contributions/RegistrationCards/Pages/ManpowerReturns.aspx",
  gst_return: OFFICIAL_URLS.gstReturn,
  gst_interim_payment: "https://www.gov.je/TaxesMoney/GST/Businesses/SmallBusiness/Pages/AnnualAccounting.aspx",
  corporate_return: OFFICIAL_URLS.companyReturn,
  annual_confirmation: OFFICIAL_URLS.annualConfirmation,
  employer_return: OFFICIAL_URLS.employerReturn,
  benefits_in_kind: OFFICIAL_URLS.benefitsInKind,
  business_name_renewal: OFFICIAL_URLS.registry,
};

type Guide = { what: string; need: readonly string[]; how: string };

/** "What do I need?" for one deadline: what it is, what to have ready and how it is done. Nothing for an unknown kind. `intro` is off where the page already says what it is. */
export function DeadlineGuide({ kind, title, locale, intro = true }: { kind: string; title: string; locale: SupportedLocale; intro?: boolean }) {
  const copy = messages[locale].setup.guide;
  const guide = (copy.kinds as Record<string, Guide | undefined>)[kind];
  if (!guide) return null;
  const page = PAGES[kind as ObligationKind];
  return (
    <details className="lh-disclosure" data-guide={kind}>
      <summary><span>{copy.open}<span className="sr-only"> {title}</span></span></summary>
      <div className={styles.disclosureBody}>
        {intro ? <p className={styles.text}>{guide.what}</p> : null}
        <p className={`${styles.text} ${styles.strong}`}>{copy.have}</p>
        <ul>{guide.need.map((item) => <li key={item}>{item}</li>)}</ul>
        <p className={`${styles.text} ${styles.strong}`}>{copy.how}</p>
        <p className={styles.text}>{guide.how}</p>
        {page ? <div><ButtonLink href={page} variant="quiet" external>{messages[locale].experience.common.source}</ButtonLink></div> : null}
      </div>
    </details>
  );
}
