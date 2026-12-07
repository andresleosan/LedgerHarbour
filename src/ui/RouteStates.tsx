"use client";

import { useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import { resolveLocale } from "@/i18n/locale";
import { ErrorState, LoadingState } from "@/ui/primitives/States";

function useCopy() {
  return messages[resolveLocale(useSearchParams()?.get("locale"))].ui;
}

export function RouteLoading() {
  const copy = useCopy();
  return <LoadingState label={copy.states.loadingDefault} />;
}

export function RouteError({ reset }: { reset: () => void }) {
  const copy = useCopy();
  return <ErrorState headingLevel={1} title={copy.states.errorTitle} body={copy.states.errorBody} retry={{ label: copy.states.retry, onClick: reset }} />;
}
