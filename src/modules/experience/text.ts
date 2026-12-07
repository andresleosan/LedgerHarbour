import { messages, type SupportedLocale } from "../../i18n/config";

/** One string of the `experience` namespace by dotted path; `{name}` placeholders are filled from `params`. */
export function t(locale: SupportedLocale, path: string, params: Record<string, string | number> = {}): string {
  let node: unknown = messages[locale].experience;
  for (const part of path.split(".")) node = (node as Record<string, unknown> | undefined)?.[part];
  if (typeof node !== "string") return path;
  return node.replace(/\{(\w+)\}/g, (whole, key: string) => (key in params ? String(params[key]) : whole));
}
