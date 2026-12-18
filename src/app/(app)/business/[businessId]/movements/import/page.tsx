import { statementAiConfigured } from "@/modules/ai/statement-ai-contract";

import { viewerCanEdit } from "../../_money/viewer-access";
import { ImportClient } from "./ImportClient";

export default async function StatementImportPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const canEdit = await viewerCanEdit(businessId);
  // LH-080: the PDF option appears only when a statement reader is configured.
  return <ImportClient businessId={businessId} canEdit={canEdit} readerOn={statementAiConfigured()} />;
}
