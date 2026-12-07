"use client";

import { DataTable } from "@/ui/primitives";

export interface SupplierRow { id: string; name: string; gstNumber: string; treatment: string }
export interface SuppliersCopy { caption: string; colName: string; colGst: string; colTreatment: string }

/** The supplier list. DataTable takes functions, so the server page hands this client wrapper plain data. */
export default function SuppliersTable({ rows, copy }: { rows: SupplierRow[]; copy: SuppliersCopy }) {
  return (
    <DataTable
      caption={copy.caption}
      captionHidden
      rows={rows}
      rowKey={(row) => row.id}
      columns={[
        { key: "name", header: copy.colName, primary: true, cell: (row) => row.name },
        { key: "gst", header: copy.colGst, cell: (row) => row.gstNumber },
        { key: "treatment", header: copy.colTreatment, cell: (row) => row.treatment },
      ]}
      empty={null}
    />
  );
}
