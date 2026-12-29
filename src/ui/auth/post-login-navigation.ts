import { withLocale } from "../../i18n/locale";
import type { SupportedLocale } from "../../i18n/config";

export type SuccessfulLoginFlow = "googleRedirectCompletion" | "email";

interface SuccessfulLoginNavigationInput {
  flow: SuccessfulLoginFlow;
  mode: "login" | "register";
  authMode: "development" | "firebase";
  isDeterministicFirebaseTest: boolean;
  locale: SupportedLocale;
  currentSearchParams: URLSearchParams | string;
}

/** Returns true when it asked the router to leave the page, false when the page stays (adapter, development, register with email). */
export function navigateAfterSuccessfulLogin(
  input: SuccessfulLoginNavigationInput,
  replace: (destination: string) => void,
): boolean {
  if (
    (input.flow !== "googleRedirectCompletion" && input.flow !== "email")
    || (input.flow === "email" && input.mode !== "login")
    || input.authMode !== "firebase"
    || input.isDeterministicFirebaseTest
  ) {
    return false;
  }

  replace(withLocale("/auth/continue", input.currentSearchParams, input.locale));
  return true;
}
