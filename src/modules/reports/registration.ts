import { emptyRegistration, type NavItem, type Registration } from "../registry/contract";

/** The navigation entry for the reports page. */
export const reportsNavItem: NavItem = { key: "reports", href: "/reports", labelKey: "reports.nav", icon: "M5 20V11M12 20V4M19 20v-6M3 20h18", order: 65, mobile: false, visible: () => true };

export const registration: Registration = { ...emptyRegistration(), navItems: [reportsNavItem] };
