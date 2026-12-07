import { viewerCanEdit } from "../_money/viewer-access";
import { MovementsClient } from "./MovementsClient";

export default async function MovementsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const canEdit = await viewerCanEdit(businessId);
  return <MovementsClient businessId={businessId} canEdit={canEdit} />;
}
