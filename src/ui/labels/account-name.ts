import { messages, type SupportedLocale } from "@/i18n/config";

import { humanLabel, labelFrom, type LabelContext } from "./human-label";

/**
 * The name of an account of the books. The ones the app gives every business are stored in English, so they are named here in the
 * reader's language; an account the owner renamed or added keeps the owner's words.
 */
export function accountName(account: { key: string; name: string }, locale: SupportedLocale, accounts?: LabelContext["accounts"]): string {
  if (account.name === account.key) return humanLabel("accountKey", account.key, locale, { accounts });
  return labelFrom(messages.en.ui.labels.accountKey, account.key, "") === account.name ? humanLabel("accountKey", account.key, locale) : account.name;
}
