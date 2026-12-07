import { viewerCanEdit } from "../../_money/viewer-access";
import { ReviewClient } from "./ReviewClient";

export default async function InvoiceReviewPage({ params }: { params: Promise<{ businessId: string; invoiceId: string }> }) {
  const { businessId, invoiceId } = await params;
  const canEdit = await viewerCanEdit(businessId);
  return <ReviewClient businessId={businessId} invoiceId={invoiceId} canEdit={canEdit} />;
}
