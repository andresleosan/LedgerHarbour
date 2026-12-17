"use client";

import { useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { Button } from "@/ui/primitives";

/** Gives a business without a workbook the app's standard categories, then lets the page show them. */
export function UseStandardCategories({ businessId, locale, onDone }: { businessId: string; locale: SupportedLocale; onDone: () => void }) {
  const copy = messages[locale].standardCategories;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const use = async () => {
    setBusy(true);
    setFailed(false);
    const response = await fetch(`/api/businesses/${businessId}/headings/standard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locale }) }).catch(() => null);
    setBusy(false);
    if (response?.ok) onDone();
    else setFailed(true);
  };
  return (
    <>
      <Button variant="primary" busy={busy} onClick={() => void use()}>{copy.use}</Button>
      {failed ? <p role="alert">{copy.failed}</p> : null}
    </>
  );
}
