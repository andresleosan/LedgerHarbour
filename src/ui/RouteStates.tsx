"use client";

import { usePathname, useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import { resolveLocale } from "@/i18n/locale";
import { ButtonLink } from "@/ui/primitives/Button";
import { PageHeader } from "@/ui/primitives/PageHeader";
import { ErrorState, LoadingState } from "@/ui/primitives/States";
import { navHref } from "@/ui/shell/nav-model";

function useCopy() {
  const locale = resolveLocale(useSearchParams()?.get("locale"));
  return { locale, copy: messages[locale].ui };
}

/** Home as this address knows it: the business that is open, the list of businesses inside the app, or the public page. */
function useHome(locale: "en" | "es"): string {
  const path = usePathname() ?? "/";
  const business = path.match(/^\/business\/[^/]+/)?.[0];
  return navHref(business ?? (path.startsWith("/admin") || path.startsWith("/portfolio") ? "/portfolio" : "/"), locale);
}

export function RouteLoading() {
  const { copy } = useCopy();
  return <LoadingState label={copy.states.loadingDefault} />;
}

/** Try again, or leave: what failed is never described. The way out loads the page afresh, so a broken state does not follow. */
export function RouteError({ reset }: { reset: () => void }) {
  const { locale, copy } = useCopy();
  const home = useHome(locale);
  return <ErrorState headingLevel={1} title={copy.states.errorTitle} body={copy.states.errorBody} retry={{ label: copy.states.retry, onClick: reset }} exit={{ label: copy.states.toHome, href: home }} />;
}

export function RouteNotFound() {
  const { locale, copy } = useCopy();
  const home = useHome(locale);
  return (
    <>
      <PageHeader title={copy.states.notFoundTitle} description={copy.states.notFoundBody} />
      <ButtonLink variant="primary" href={home}>{copy.states.toHome}</ButtonLink>
    </>
  );
}
