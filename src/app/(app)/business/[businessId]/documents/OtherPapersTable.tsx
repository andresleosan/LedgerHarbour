"use client";

import { ButtonLink, DataTable } from "@/ui/primitives";

export interface OtherPaperRow { id: string; fileName: string; typeLabel: string; year: string; uploaded: string }
export interface OtherPapersCopy { caption: string; colFile: string; colType: string; colYear: string; colUploaded: string; download: string }

/** The papers that are only filed, never read. DataTable takes functions, so the server page hands this client wrapper plain data. */
export default function OtherPapersTable({ rows, copy }: { rows: OtherPaperRow[]; copy: OtherPapersCopy }) {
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
      actions={(row) => <ButtonLink variant="quiet" href={`/api/documents/${row.id}/download`}>{copy.download}<span className="sr-only"> {row.fileName}</span></ButtonLink>}
      empty={null}
    />
  );
}
