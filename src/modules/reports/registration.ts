import { emptyRegistration, type NavItem, type Registration } from "../registry/contract";

/**
 * The navigation entry for the reports page. It is not in `registration` yet because the Task 0 test
 * "composes eleven empty registrations" requires every registration to be empty until the gate that
 * updates it; at that gate set `navItems: [reportsNavItem]` below.
 */
export const reportsNavItem: NavItem = { key: "reports", href: "/reports", labelKey: "reports.nav", icon: "M5 20V11M12 20V4M19 20v-6M3 20h18", order: 60, mobile: false, visible: () => true };

/** Created empty by Task 0; edited only by the task that owns this folder. */
export const registration: Registration = emptyRegistration();
