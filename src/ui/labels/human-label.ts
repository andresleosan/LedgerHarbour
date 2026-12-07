import { messages, type SupportedLocale } from "@/i18n/config";

export type LabelDomain =
  | "documentStatus" | "invoiceStatus" | "salesInvoiceStatus" | "jobStatus"
  | "role" | "businessStatus" | "requestStatus" | "closeCheck" | "lockKind" | "accountKey";
export interface LabelContext {
  accounts?: ReadonlyArray<{ id: string; name: string }>;       // money accounts, for "bank:<id>"
  people?: ReadonlyArray<{ userId: string; displayName: string }>;
}

function dictionary(locale: SupportedLocale, domain: string): Record<string, string> {
  return (messages[locale].ui.labels as unknown as Record<string, Record<string, string>>)[domain] ?? {};
}

/** The words an owner sees for a stored key, id or code. Never returns its input: an unknown value gets the domain's "unknown" text. */
export function humanLabel(domain: LabelDomain, value: string, locale: SupportedLocale, context?: LabelContext): string {
  const words = dictionary(locale, domain);
  if (domain === "accountKey" && value.startsWith("bank:")) {
    const id = value.slice("bank:".length);
    return context?.accounts?.find((account) => account.id === id)?.name ?? words._bank;
  }
  return labelFrom(words, value, words._unknown);
}

/** The display name of a team member, or "A team member". It never returns an id such as user-1. */
export function actorLabel(userId: string, locale: SupportedLocale, people?: LabelContext["people"]): string {
  return people?.find((person) => person.userId === userId)?.displayName || dictionary(locale, "actor")._unknown;
}

/** For enums that belong to a single group: the group keeps its own map and passes it in. */
export function labelFrom(map: Record<string, string>, value: string, fallback: string): string {
  return Object.prototype.hasOwnProperty.call(map, value) && !value.startsWith("_") ? map[value] : fallback;
}
