import type { PackBuilder } from "../builder";
import { annualConfirmationBuilder } from "./annual-confirmation";
import { benefitsInKindBuilder } from "./benefits-in-kind";
import { companyAccountsBuilder } from "./company-accounts";
import { corporateReturnBuilder } from "./corporate-return";
import { distributionsBuilder } from "./distributions";
import { employerReturnBuilder } from "./employer-return";
import { gstReturnBuilder } from "./gst-return";
import { manpowerReturnBuilder } from "./manpower-return";
import { partnershipBuilder } from "./partnership";
import { selfEmploymentBuilder } from "./self-employment";
import { soleTraderPaymentsBuilder } from "./sole-trader-payments";
import { FILING_ERROR_CODES, FilingError, type PackKind } from "../types";

const BUILDERS: Partial<Record<PackKind, PackBuilder>> = {
  gst_return: gstReturnBuilder,
  self_employment: selfEmploymentBuilder,
  sole_trader_payments: soleTraderPaymentsBuilder,
  partnership: partnershipBuilder,
  company_accounts: companyAccountsBuilder,
  corporate_return: corporateReturnBuilder,
  distributions: distributionsBuilder,
  employer_return: employerReturnBuilder,
  benefits_in_kind: benefitsInKindBuilder,
  manpower_return: manpowerReturnBuilder,
  annual_confirmation: annualConfirmationBuilder,
};

/** The builder of a kind. A kind whose builder is not written yet refuses to build. */
export function builderFor(kind: PackKind): PackBuilder {
  const builder = BUILDERS[kind];
  if (!builder) throw new FilingError(FILING_ERROR_CODES.KIND_NOT_BUILT, { kind });
  return builder;
}
