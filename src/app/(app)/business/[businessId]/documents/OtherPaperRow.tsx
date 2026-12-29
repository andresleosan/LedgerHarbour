"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { Notice, Row, RowMore, useToast } from "@/ui/primitives";

import { downloadHref, openingText, openPaper } from "./open-paper";
import { useRemovePaper } from "./RemovePaper";

/** A paper that is only filed, never read: its line opens it. */
export function OtherPaperRow({ businessId, locale, canEdit, id, fileName, mimeType, detail }: {
  businessId: string; locale: SupportedLocale; canEdit: boolean; id: string; fileName: string; mimeType: string;
  /** "Loan agreement · 2026 · Uploaded 29 Dec 2026". */
  detail: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const copy = messages[locale].documentList;
  const { upload, removePaper } = messages[locale].capture;
  const [filing, setFiling] = useState(false);
  const [failed, setFailed] = useState(false);
  const rowId = `doc-${id}`;
  const { remove, busy, refusal } = useRemovePaper({ businessId, documentId: id, fileName, from: () => document.getElementById(rowId) });
  /** Filed as something else by mistake: a purchase again, to be read as one. */
  const asInvoice = async () => {
    setFiling(true); setFailed(false);
    const response = await fetch(`/api/documents/${id}/as-invoice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    setFiling(false);
    if (!response?.ok) { setFailed(true); return; }
    toast.show({ message: copy.nowInvoice });
    router.refresh();
  };
  return (
    <Row
      id={rowId} detail={detail} title={<>{fileName}<span className="sr-only"> {openingText(mimeType, locale)}</span></>} onSelect={() => openPaper(id, mimeType)}
      action={(
        <RowMore
          name={fileName} disabled={busy || filing}
          actions={[
            { label: copy.download, href: downloadHref(id) },
            ...(canEdit ? [{ label: upload.isInvoice, onSelect: () => void asInvoice() }, { label: removePaper.button, onSelect: () => void remove() }] : []),
          ]}
        />
      )}
      below={failed || refusal ? <>{failed ? <Notice tone="error">{upload.refileFailed}</Notice> : null}{refusal}</> : undefined}
    />
  );
}
