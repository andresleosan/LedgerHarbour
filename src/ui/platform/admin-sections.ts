/** The sections of the platform admin pages and the statuses each table can be filtered by. Plain module: server pages import it. */
export type AdminSection = "all" | "businesses" | "projects" | "administrators";

export const BUSINESS_STATUSES = ["pending", "active", "suspended", "rejected"] as const;
export const PROJECT_STATUSES = ["pending", "active", "suspended", "rejected"] as const;
export const PLATFORM_ADMINISTRATOR_STATUSES = ["active", "inactive"] as const;
export const ADMINISTRATOR_STATUSES = ["pending", "active", "suspended", "revoked"] as const;

const SECTION_STATUSES: Record<AdminSection, readonly string[]> = {
  all: [],
  businesses: BUSINESS_STATUSES,
  projects: PROJECT_STATUSES,
  administrators: [...new Set<string>([...PLATFORM_ADMINISTRATOR_STATUSES, ...ADMINISTRATOR_STATUSES])],
};

/** `?status=` is accepted only when it is one of the section's statuses; anything else means "all". */
export function parseInitialStatus(section: AdminSection, value: string | string[] | undefined): string {
  return typeof value === "string" && SECTION_STATUSES[section].includes(value) ? value : "all";
}
