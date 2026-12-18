import { viewerCanEdit } from "../../_money/viewer-access";
import { ReviewClient } from "./ReviewClient";

export default async function ReviewPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const canEdit = await viewerCanEdit(businessId);
  return <ReviewClient businessId={businessId} canEdit={canEdit} />;
}
