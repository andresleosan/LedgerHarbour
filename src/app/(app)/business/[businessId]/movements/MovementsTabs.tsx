"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { useUrlLocale } from "@/ui/useUrlLocale";

import local from "./movements.module.css";

/** LH-081: Movements and «Por revisar (N)». N is the same set the tray and the close checks count. */
export function MovementsTabs({ businessId, current, count }: { businessId: string; current: "movements" | "review"; count?: number | null }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].review;
  const [fetched, setFetched] = useState<number | null>(null);
  const known = count ?? null;
  useEffect(() => {
    if (known !== null) return;
    let live = true;
    fetch(`/api/businesses/${businessId}/review?limit=1`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { total?: number } | null) => { if (live && typeof body?.total === "number") setFetched(body.total); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [businessId, known]);
  const total = known ?? fetched;
  return (
    <nav className={local.tabs} aria-label={copy.tabsLabel}>
      <Link className={local.tab} href={hrefFor(`/business/${businessId}/movements`)} aria-current={current === "movements" ? "page" : undefined}>{copy.tabMovements}</Link>
      <Link className={local.tab} href={hrefFor(`/business/${businessId}/movements/review`)} aria-current={current === "review" ? "page" : undefined}>
        {total === null ? copy.tabReview : copy.tabReviewCount.replace("{count}", String(total))}
      </Link>
    </nav>
  );
}
