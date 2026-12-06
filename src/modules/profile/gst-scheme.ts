import type { BusinessId } from "../tenancy/types";
import type { GstScheme } from "./contract";
import type { ProfileDependencies } from "./dependencies";

export interface GstSchemeChange {
  businessId: BusinessId;
  scheme: GstScheme;
  /** ISO date the scheme applies from. */
  effectiveFrom: string;
}

export type GstSchemeValidator = (change: GstSchemeChange, deps: ProfileDependencies) => Promise<void>;

let activeValidator: GstSchemeValidator | null = null;

/**
 * The one door every change of the `gst_scheme` answer goes through. It does nothing until the GST eligibility check
 * is wired in at Gate B, either by `setGstSchemeValidator` or by editing this body. A validator refuses a change by
 * throwing `ProfileError(GST_SCHEME_NOT_ALLOWED)`, and the answer is then not saved.
 */
export async function validateGstSchemeChange(change: GstSchemeChange, deps: ProfileDependencies): Promise<void> {
  await activeValidator?.(change, deps);
}

/** Installs the eligibility check; `null` removes it (tests). */
export function setGstSchemeValidator(validator: GstSchemeValidator | null): void {
  activeValidator = validator;
}
