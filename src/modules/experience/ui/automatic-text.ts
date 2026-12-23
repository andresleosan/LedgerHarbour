import type { SupportedLocale } from "../../../i18n/config";
import type { AutomaticWork } from "../pending";
import { t } from "../text";

/** "Este mes la app registró sola 4 papeles y 12 líneas del banco.", or "" when it entered nothing. */
export function automaticSentence({ papers, lines }: AutomaticWork, locale: SupportedLocale): string {
  const parts = [
    papers > 0 ? t(locale, papers === 1 ? "auto.paper" : "auto.papers", { count: papers }) : "",
    lines > 0 ? t(locale, lines === 1 ? "auto.line" : "auto.lines", { count: lines }) : "",
  ].filter(Boolean);
  if (parts.length === 0) return "";
  return t(locale, "auto.sentence", { work: parts.length === 2 ? t(locale, "auto.and", { first: parts[0], second: parts[1] }) : parts[0] });
}
