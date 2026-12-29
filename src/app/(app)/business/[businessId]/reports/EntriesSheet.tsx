"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { DrillEntry } from "@/modules/reports/ledger-read";
import type { Drill } from "@/modules/reports/types";
import { formatDate, formatMoney } from "@/ui/format";
import { Button, ButtonLink, DataTable, LoadingState, Notice, Sheet } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";
import styles from "./reports.module.css";

type DrillState =
  | { label: string; figure: Drill; status: "loading" | "error" }
  | { label: string; figure: Drill; status: "ready"; entries: DrillEntry[]; totalPence: number };

/** The entries behind an amount, over the page: `open` asks for them and `sheet` is where they show. */
export function useEntries(businessId: string, locale: SupportedLocale): { open(label: string, figure: Drill): void; sheet: ReactNode } {
  const copy = messages[locale].reports.drill;
  const [drill, setDrill] = useState<DrillState | null>(null);
  const latest = useRef(0);

  const open = useCallback((label: string, figure: Drill) => {
    const ticket = ++latest.current;
    setDrill({ label, figure, status: "loading" });
    void (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/reports/entries?drill=${encodeURIComponent(JSON.stringify(figure))}`);
        if (!response.ok) throw new Error();
        const body = await response.json() as { entries: DrillEntry[]; totalPence: number };
        if (ticket === latest.current) setDrill({ label, figure, status: "ready", ...body });
      } catch {
        if (ticket === latest.current) setDrill({ label, figure, status: "error" });
      }
    })();
  }, [businessId]);
  const close = () => { latest.current += 1; setDrill(null); };

  const title = copy.title.replace("{row}", () => drill?.label ?? "");
  const total = drill?.status === "ready" ? <strong>{copy.total} {formatMoney(drill.totalPence)}</strong> : null;

  const sheet = (
    <Sheet open={drill !== null} onClose={close} title={title}>
      {drill?.status === "loading" ? <LoadingState label={copy.loading} rows={2} /> : null}
      {drill?.status === "error" ? (
        <div className={compact.stack}>
          <Notice tone="error">{copy.loadError}</Notice>
          <div className="lh-actions"><Button variant="secondary" onClick={() => open(drill.label, drill.figure)}>{copy.retry}</Button></div>
        </div>
      ) : null}
      {drill?.status === "ready" ? (
        <div className={compact.stack}>
          <DataTable
            compact
            caption={title}
            captionHidden
            columns={[
              {
                key: "what",
                header: copy.description,
                primary: true,
                cell: (entry: DrillEntry) => (
                  <span className={styles.entry}>
                    {entry.narrative}
                    {entry.documentHref ? <ButtonLink href={entry.documentHref} variant="quiet">{copy.document}</ButtonLink> : null}
                  </span>
                ),
              },
              { key: "date", header: copy.date, hideLabelInCard: true, nowrap: true, cell: (entry: DrillEntry) => formatDate(entry.date, locale) },
              { key: "amount", header: copy.amount, align: "end", cell: (entry: DrillEntry) => formatMoney(entry.pence) },
            ]}
            rows={drill.entries}
            rowKey={(entry) => entry.id}
            empty={total}
            footer={total}
          />
        </div>
      ) : null}
    </Sheet>
  );
  return { open, sheet };
}
