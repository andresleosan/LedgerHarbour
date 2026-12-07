import { viewerAccess } from "../../viewer-access";
import { InvoiceDetailClient } from "./InvoiceDetailClient";

export default async function InvoiceDetailPage({ params }: { params: Promise<{ businessId: string; invoiceId: string }> }) {
  const { businessId, invoiceId } = await params;
  return <InvoiceDetailClient businessId={businessId} invoiceId={invoiceId} access={await viewerAccess(businessId)} />;
}
