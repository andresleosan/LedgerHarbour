import type { BusinessId } from "../tenancy/types";
import type { GstScheme } from "./contract";
import type { ProfileDependencies } from "./dependencies";
import { PROFILE_ERROR_CODES, ProfileError } from "./errors";

export interface GstSchemeChange {
  businessId: BusinessId;
  scheme: GstScheme;
  /** ISO date the scheme applies from. */
  effectiveFrom: string;
}

export type GstSchemeValidator = (change: GstSchemeChange, deps: ProfileDependencies) => Promise<void>;

/** Cash and annual accounting are refused when the last 12 months of taxable sales are above the rule's limit (GST-3). */
const eligibilityValidator: GstSchemeValidator = async (change, deps) => {
  // Loaded here, not at the top: the GST module reads profiles, and this module is read by the profile service.
  const { checkSchemeEligibility } = await import("../gst/schemes");
  const result = await checkSchemeEligibility(change.businessId, change.scheme, change.effectiveFrom, { ledger: deps.ledger });
  if (!result.allowed) throw new ProfileError(PROFILE_ERROR_CODES.GST_SCHEME_NOT_ALLOWED);
};

let activeValidator: GstSchemeValidator | null = eligibilityValidator;

/** The one door every change of the `gst_scheme` answer goes through; a refusal is `ProfileError(GST_SCHEME_NOT_ALLOWED)` and the answer is then not saved. */
export async function validateGstSchemeChange(change: GstSchemeChange, deps: ProfileDependencies): Promise<void> {
  await activeValidator?.(change, deps);
}

/** Replaces the eligibility check; `null` removes it (tests). */
export function setGstSchemeValidator(validator: GstSchemeValidator | null): void {
  activeValidator = validator;
}
