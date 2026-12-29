import { viewerAccess } from "../sales/viewer-access";
import { YearClient } from "./YearClient";

export default async function YearPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <YearClient businessId={businessId} access={await viewerAccess(businessId)} />;
}
