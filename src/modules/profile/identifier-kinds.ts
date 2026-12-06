/** Kept apart from the repository so a screen can list the kinds without bundling the database code. */
export const IDENTIFIER_KINDS = ["tin", "gstNumber", "socialSecurityNumber", "employerReference", "businessLicenceReference", "jfscRegistrationNumber"] as const;
export type IdentifierKind = (typeof IDENTIFIER_KINDS)[number];
