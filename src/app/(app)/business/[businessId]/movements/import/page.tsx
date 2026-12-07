import { viewerCanEdit } from "../../_money/viewer-access";
import { ImportClient } from "./ImportClient";

export default async function StatementImportPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const canEdit = await viewerCanEdit(businessId);
  return <ImportClient businessId={businessId} canEdit={canEdit} />;
}
