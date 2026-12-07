import { emptyRegistration, type NavItem, type Registration } from "../registry/contract";

const INBOX_ICON = "M4 13l2-8h12l2 8M4 13v6h16v-6M4 13h5l1 2h4l1-2h5";
const MONTHLY_ICON = "M4 6h16v15H4zM4 10h16M8 3v6M16 3v6M8 15l3 3 5-6";
const ACTIVITY_ICON = "M4 12h4l3-8 4 16 3-8h2";

export const experienceNavItems: NavItem[] = [
  { key: "inbox", href: "/inbox", labelKey: "experience.nav.inbox", icon: INBOX_ICON, order: 10, mobile: true, visible: () => true },
  { key: "monthly", href: "/monthly", labelKey: "experience.nav.monthly", icon: MONTHLY_ICON, order: 25, mobile: false, visible: () => true },
  { key: "activity", href: "/activity", labelKey: "experience.nav.activity", icon: ACTIVITY_ICON, order: 90, mobile: false, visible: () => true },
];

/** Navigation only. The inbox composes the other registrations' sources when it runs, so this file adds no source of its own. */
export const registration: Registration = { ...emptyRegistration(), navItems: experienceNavItems };
