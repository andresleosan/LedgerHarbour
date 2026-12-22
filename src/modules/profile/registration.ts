import { messages } from "../../i18n/config";
import { emptyRegistration, type InboxItem, type InboxSource, type NavItem, type Registration } from "../registry/contract";
import { daysBetween, addDays } from "./dates";

const PERSON_ICON = "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6";

const navItems: NavItem[] = [
  { key: "calendar", href: "/calendar", labelKey: "profile.nav.calendar", icon: "year", order: 20, mobile: true, visible: () => true },
  { key: "profile", href: "/profile", labelKey: "profile.nav.profile", icon: PERSON_ICON, order: 80, mobile: false, visible: () => true },
];

/** How far back an overdue obligation is still shown in the inbox, and how far ahead a deadline is. */
const OVERDUE_DAYS = 60;
const AHEAD_DAYS = 30;

const copy = messages.en.profile;

function kindTitle(kind: string): string {
  return (copy.kinds as Record<string, string>)[kind] ?? kind.replace(/_/g, " ");
}

/** Deadlines not yet filed or paid, and threshold warnings, as inbox items in plain English. */
export const profileInbox: InboxSource = {
  async list(businessId, actorId): Promise<InboxItem[]> {
    // Loaded here, not at the top: the registry imports this file, and the services import the registry.
    const [{ profileDependencies }, { getSetupState, listObligationPeriodsFor }, { thresholdWarnings }, { ProfileError }] = await Promise.all([
      import("./dependencies"),
      import("./service"),
      import("./watch"),
      import("./errors"),
    ]);
    const deps = profileDependencies();
    const today = new Date().toISOString().slice(0, 10);
    try {
      // Until the owner says what kind of business it is, any deadline would be a guess: ask instead.
      const setupDone = (await getSetupState(businessId, actorId, deps)).done;
      const periods = !setupDone ? [] : await listObligationPeriodsFor(businessId, actorId, { from: addDays(today, -OVERDUE_DAYS), to: addDays(today, AHEAD_DAYS) }, deps);
      const items: InboxItem[] = periods
        .filter((period) => period.status !== "filed" && period.status !== "paid")
        .map((period) => {
          const remaining = daysBetween(today, period.dueDate);
          return {
            id: `deadline:${period.kind}:${period.periodKey}`,
            kind: "deadline",
            title: `${kindTitle(period.kind)}: due ${period.dueDate}`,
            why: remaining < 0 ? `This was due ${-remaining} day${remaining === -1 ? "" : "s"} ago and is not marked as done.` : `This is due in ${remaining} day${remaining === 1 ? "" : "s"}.`,
            ifSkipped: "It will stay overdue and the authority may charge a late fee.",
            href: `/business/${businessId}/calendar`,
            urgency: remaining <= 7 ? 3 : remaining <= 14 ? 2 : 1,
            dueDate: period.dueDate,
          } satisfies InboxItem;
        });
      if (!setupDone) {
        items.push({
          id: "setup:business",
          kind: "setup",
          ...messages.en.setup.inbox,
          href: `/business/${businessId}/setup`,
          urgency: 3,
          dueDate: null,
        });
      }
      for (const warning of await thresholdWarnings(businessId, today, deps)) {
        const text = (copy.watch as unknown as Record<string, Record<string, string>>)[warning.kind];
        items.push({
          id: `watch:${warning.kind}`,
          kind: "threshold",
          title: text[warning.level] ?? text.reached,
          why: "The app compares the last 12 months of sales with the official limit.",
          ifSkipped: "You may miss a registration or a change in what you have to file.",
          href: `/business/${businessId}/calendar`,
          urgency: warning.level === "reached" ? 3 : 2,
          dueDate: null,
        });
      }
      return items;
    } catch (error) {
      if (error instanceof ProfileError) return [];
      throw error;
    }
  },
};

/** Edited only by the task that owns this folder. */
export const registration: Registration = { ...emptyRegistration(), navItems, inboxSources: [profileInbox] };
