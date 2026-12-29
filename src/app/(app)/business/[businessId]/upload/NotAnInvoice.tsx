"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { messages } from "@/i18n/config";
import { Button, Field, Notice, Select } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import uploadStyles from "./upload.module.css";

/** The papers that are only kept, never read. */
export const OTHER_TYPES = ["loan", "asset_purchase", "licence", "payroll", "prior_accounts", "other"] as const;

/** The way back when a paper was taken for an invoice: folded until it is needed. */
export function NotAnInvoice({ businessId, documentId, fileName, onKept, onStatement, startOpen, onClose }: {
  businessId: string; documentId: string; fileName: string; onKept(): void;
  /** Filed as a statement, with its reading when one started; without this, its page opens. */
  onStatement?(readingId: string | null): void;
  /** Drawn already open, because it was asked for somewhere else; `onClose` when it is folded again. */
  startOpen?: boolean;
  onClose?(): void;
}) {
  const { locale, hrefFor } = useUrlLocale();
  const router = useRouter();
  const text = messages[locale].capture.upload;
  const types = messages[locale].purchases.upload.types;
  const [asking, setAsking] = useState(false);
  const [type, setType] = useState<string>("other");
  const [busy, setBusy] = useState<"statement" | "other" | null>(null);
  const [failed, setFailed] = useState(false);
  const hint = <span className="sr-only"> {fileName}</span>;

  const refile = async (kind: "statement" | "other") => {
    setBusy(kind); setFailed(false);
    try {
      const response = await fetch(`/api/documents/${documentId}/type`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: kind === "statement" ? "bank_statement" : type }) });
      if (!response.ok) { setFailed(true); return; }
      if (kind === "other") { onKept(); return; }
      const { statementReadingId } = await response.json() as { statementReadingId: string | null };
      if (onStatement) { onStatement(statementReadingId); return; }
      router.push(statementHref(hrefFor(`/business/${businessId}/movements/import`), statementReadingId));
    } catch { setFailed(true); } finally { setBusy(null); }
  };

  return (
    <details className={uploadStyles.fold} open={startOpen} onToggle={(event) => { if (!event.currentTarget.open) onClose?.(); }}>
      <summary>{text.notInvoice}{hint}</summary>
      <div className={uploadStyles.foldBody}>
        <div className="lh-row-actions">
          <Button busy={busy === "statement"} disabled={busy !== null} onClick={() => void refile("statement")}>{text.isStatement}{hint}</Button>
          <Button aria-expanded={asking} disabled={busy !== null} onClick={() => setAsking((open) => !open)}>{text.isOther}{hint}</Button>
        </div>
        {asking ? (
          <>
            <Field label={text.otherType}>
              {(control) => <Select {...control} value={type} onChange={(event) => setType(event.target.value)}>{OTHER_TYPES.map((value) => <option key={value} value={value}>{types[value]}</option>)}</Select>}
            </Field>
            <div><Button variant="primary" busy={busy === "other"} disabled={busy !== null} onClick={() => void refile("other")}>{text.keep}{hint}</Button></div>
          </>
        ) : null}
        {failed ? <Notice tone="error">{text.refileFailed}</Notice> : null}
      </div>
    </details>
  );
}

/** The bank's import, opened on a reading already started when there is one. */
export const statementHref = (base: string, readingId: string | null) => (readingId ? `${base}&reading=${encodeURIComponent(readingId)}` : base);
