import { SalesClient } from "./SalesClient";
import { viewerAccess } from "./viewer-access";

export default async function SalesPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <SalesClient businessId={businessId} access={await viewerAccess(businessId)} />;
}
