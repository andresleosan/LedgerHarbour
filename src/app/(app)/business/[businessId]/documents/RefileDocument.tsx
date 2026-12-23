"use client";

import { useRouter } from "next/navigation";

import { NotAnInvoice } from "../upload/NotAnInvoice";

/** "It is not an invoice" on the documents page: the page is read again once the paper is filed as something else. */
export default function RefileDocument(props: { businessId: string; documentId: string; fileName: string }) {
  const router = useRouter();
  return <NotAnInvoice {...props} onKept={() => router.refresh()} />;
}
