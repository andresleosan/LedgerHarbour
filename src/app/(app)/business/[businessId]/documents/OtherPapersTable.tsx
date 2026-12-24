"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, ButtonLink, DataTable, Notice, useToast } from "@/ui/primitives";

import RemovePaper from "./RemovePaper";

export interface OtherPaperRow { id: string; fileName: string; typeLabel: string; year: string; uploaded: string }
export interface OtherPapersCopy { caption: string; colFile: string; colType: string; colYear: string; colUploaded: string; download: string; isInvoice: string; nowInvoice: string; failed: string }

/** The papers that are only filed, never read. DataTable takes functions, so the server page hands this client wrapper plain data. */
export default function OtherPapersTable({ businessId, rows, copy, canEdit }: { businessId: string; rows: OtherPaperRow[]; copy: OtherPapersCopy; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** Filed as something else by mistake: a purchase again, to be read as one. */
  const asInvoice = async (id: string) => {
    setBusy(id); setFailed(null);
    const response = await fetch(`/api/documents/${id}/as-invoice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    setBusy(null);
    if (!response?.ok) { setFailed(id); return; }
    toast.show({ message: copy.nowInvoice });
    router.refresh();
  };
  return (
    <DataTable
      compact
      caption={copy.caption}
      captionHidden
      rows={rows}
      rowKey={(row) => row.id}
      columns={[
        { key: "file", header: copy.colFile, primary: true, cell: (row) => row.fileName },
        { key: "type", header: copy.colType, hideLabelInCard: true, cell: (row) => row.typeLabel },
        { key: "year", header: copy.colYear, hideLabelInCard: true, cell: (row) => row.year },
        { key: "uploaded", header: copy.colUploaded, hideLabelInCard: true, cell: (row) => row.uploaded },
      ]}
      actions={(row) => (
        <>
          <ButtonLink variant="quiet" href={`/api/documents/${row.id}/download`}>{copy.download}<span className="sr-only"> {row.fileName}</span></ButtonLink>
          {canEdit ? <Button variant="quiet" busy={busy === row.id} disabled={busy !== null} onClick={() => void asInvoice(row.id)}>{copy.isInvoice}<span className="sr-only"> {row.fileName}</span></Button> : null}
          {canEdit ? <RemovePaper businessId={businessId} documentId={row.id} fileName={row.fileName} /> : null}
          {failed === row.id ? <Notice tone="error">{copy.failed}</Notice> : null}
        </>
      )}
      empty={null}
    />
  );
}
