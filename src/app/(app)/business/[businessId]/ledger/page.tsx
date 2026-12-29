import { viewerAccess } from "../sales/viewer-access";
import { LedgerClient } from "./LedgerClient";

export default async function LedgerPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <LedgerClient businessId={businessId} access={await viewerAccess(businessId)} />;
}
