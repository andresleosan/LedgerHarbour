"use client";

import { useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import { withLocale, resolveLocale } from "@/i18n/locale";
import { ButtonLink } from "@/ui/primitives";
import styles from "@/ui/auth/auth.module.css";
import { RouteError } from "@/ui/RouteStates";

/** The error page of the sign-in pages: the usual retry, and a way back to sign in. */
export default function AuthRouteError({ reset }: { error: Error; reset: () => void }) {
  const searchParams = useSearchParams();
  const locale = resolveLocale(searchParams?.get("locale"));
  return (
    <main id="main">
      <RouteError reset={reset} />
      <div className={`lh-actions ${styles.errorActions}`}>
        <ButtonLink href={withLocale("/login", "", locale)} variant="secondary">{messages[locale].auth.register.goToSignIn}</ButtonLink>
      </div>
    </main>
  );
}
