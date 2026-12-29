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
export function ReadOnlyFields({ children, say = true, hide }: { children: ReactNode; /** False where the page says it once already. */ say?: boolean; /** Shows the sentence and not the form. */ hide?: boolean }) {
  const { locale } = useUrlLocale();
  if (useCanEdit()) return children;
  const notice = say ? <Notice tone="info">{messages[locale].ui.states.readOnly}</Notice> : null;
  if (hide) return notice;
  return (
    <>
      {notice}
      <fieldset className="lh-contents" disabled>{children}</fieldset>
    </>
  );
}
