import type { SupportedLocale } from "./config";

/** The language somebody chose with the language links, for an address that names none: a bookmark, or the app's icon. */
export const LANGUAGE_COOKIE = "lh-language";

export function rememberLanguage(language: SupportedLocale): void {
  document.cookie = `${LANGUAGE_COOKIE}=${language}; path=/; max-age=31536000; samesite=lax`;
}
