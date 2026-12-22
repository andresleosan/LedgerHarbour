import { messages, type SupportedLocale } from "../../i18n/config";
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

function kindTitle(kind: string, locale: SupportedLocale = "en"): string {
  return (messages[locale].profile.kinds as Record<string, string>)[kind] ?? kind.replace(/_/g, " ");
}

/** Deadlines not yet filed or paid, and threshold warnings, as inbox items in plain words. */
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
            es: {
              title: `${kindTitle(period.kind, "es")}: vence el ${period.dueDate}`,
              why: remaining < 0 ? `Venció hace ${-remaining} ${remaining === -1 ? "día" : "días"} y no está marcado como hecho.` : `Vence en ${remaining} ${remaining === 1 ? "día" : "días"}.`,
              ifSkipped: "Seguirá fuera de plazo y te pueden cobrar un recargo.",
            },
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
          es: messages.es.setup.inbox,
          href: `/business/${businessId}/setup`,
          urgency: 3,
          dueDate: null,
        });
      }
      for (const warning of await thresholdWarnings(businessId, today, deps)) {
        const said = (locale: SupportedLocale) => {
          const text = (messages[locale].profile.watch as unknown as Record<string, Record<string, string>>)[warning.kind];
          return text[warning.level] ?? text.reached;
        };
        items.push({
          id: `watch:${warning.kind}`,
          kind: "threshold",
          title: said("en"),
          why: "The app compares the last 12 months of sales with the official limit.",
          ifSkipped: "You may miss a registration or a change in what you have to file.",
          es: { title: said("es"), why: "La app compara tus ventas de los últimos 12 meses con el límite oficial.", ifSkipped: "Podrías pasar por alto un registro o un cambio en lo que tienes que presentar." },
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
