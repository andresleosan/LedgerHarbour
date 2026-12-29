"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { messages } from "@/i18n/config";
import { PageHeader } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { fill } from "../movements-shared";
import { PendingLines } from "./PendingLines";

/** The bank lines waiting for the owner, all of them, and what was placed by itself. */
export function ReviewClient({ businessId }: { businessId: string }) {
  const { locale } = useUrlLocale();
  const line = useSearchParams().get("line") ?? undefined;
  const [total, setTotal] = useState(0);
  const copy = messages[locale].review;
  return (
    <div className="lh-page">
      <PageHeader title={total > 0 ? fill(copy.titleCount, { count: total }) : copy.title} />
      <PendingLines businessId={businessId} locale={locale} line={line} onTotal={setTotal} onChanged={pendingChanged} />
    </div>
  );
}
