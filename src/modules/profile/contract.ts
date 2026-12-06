import type { BusinessId } from "../tenancy/types";

export type LegalForm = "sole_trader" | "company" | "partnership";
export type ProfileCode = "S1" | "S2" | "C1" | "C2" | "P" | "unsupported";
export type GstScheme = "invoice" | "cash" | "retail" | "annual";

export interface ProfileAt {
  legalForm: LegalForm;
  code: ProfileCode;
  unsupportedReason: string | null;
  employer: boolean;
  gst: { registered: boolean; scheme: GstScheme; frequency: "quarterly" | "monthly"; customsApproved: boolean };
  yearEnd: { month: number; day: number };
}

export interface ProfileReader {
  profileAt(businessId: BusinessId, date: string): Promise<ProfileAt>;
}

/** A business with no answers reads as this, so today's businesses keep working. */
export function defaultProfile(): ProfileAt {
  return {
    legalForm: "sole_trader",
    code: "S1",
    unsupportedReason: null,
    employer: false,
    gst: { registered: false, scheme: "invoice", frequency: "quarterly", customsApproved: false },
    yearEnd: { month: 12, day: 31 },
  };
}

/** The reader every context uses until Task 1 replaces it. */
export function createDefaultProfileReader(): ProfileReader {
  return { profileAt: async () => defaultProfile() };
}
