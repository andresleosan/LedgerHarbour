import { emptyRegistration, type Registration } from "../registry/contract";

/** The reports live in the main navigation for every business, whatever its profile. */
export const registration: Registration = {
  ...emptyRegistration(),
  navItems: [
    { key: "reports", href: "/reports", labelKey: "reports.nav", icon: "M5 20V11M12 20V4M19 20v-6M3 20h18", order: 60, mobile: false, visible: () => true },
  ],
};
