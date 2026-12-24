"use client";

import type { ReactNode } from "react";

import { messages } from "@/i18n/config";
import { Notice } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { useCanEdit } from "./viewer-context";

/**
 * Forms shown to somebody who may only look: one sentence says so and every field and button inside is switched off,
 * instead of letting them fill something in that the server will refuse. Links and folds keep working.
 */
export function ReadOnlyFields({ children, say = true }: { children: ReactNode; /** False where the page says it once already. */ say?: boolean }) {
  const { locale } = useUrlLocale();
  if (useCanEdit()) return children;
  return (
    <>
      {say ? <Notice tone="info">{messages[locale].ui.states.readOnly}</Notice> : null}
      <fieldset className="lh-contents" disabled>{children}</fieldset>
    </>
  );
}
