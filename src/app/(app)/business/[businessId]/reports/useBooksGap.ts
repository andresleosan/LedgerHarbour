"use client";

import { useEffect, useState } from "react";

import type { ProfitGap } from "@/modules/ledger/profit-gap";

export interface BooksGap { status: "loading" | "ready" | "error"; gap: ProfitGap | null }

/** Why money sits outside every category at the end of these dates. `range: null` asks nothing. */
export function useBooksGap(businessId: string, range: { from: string; to: string } | null): BooksGap {
  const from = range?.from;
  const to = range?.to;
  const key = from && to ? `${businessId} ${from} ${to}` : null;
  const [answer, setAnswer] = useState<{ key: string; status: "ready" | "error"; gap: ProfitGap | null } | null>(null);

  useEffect(() => {
    if (!key || !from || !to) return;
    let current = true;
    void (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/reports/profit-and-loss?${new URLSearchParams({ from, to })}`);
        if (!response.ok) throw new Error();
        const { incomplete } = await response.json() as { incomplete?: ProfitGap | null };
        if (current) setAnswer({ key, status: "ready", gap: incomplete ?? null });
      } catch { if (current) setAnswer({ key, status: "error", gap: null }); }
    })();
    return () => { current = false; };
  }, [businessId, key, from, to]);

  if (!key) return { status: "ready", gap: null };
  // The answer about other dates is not an answer about these.
  return answer?.key === key ? { status: answer.status, gap: answer.gap } : { status: "loading", gap: null };
}
