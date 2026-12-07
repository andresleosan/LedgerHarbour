import { loadPageAccess } from "../_lib/page-access";
import DangerZoneView from "./DangerZoneView";

export default async function DangerZonePage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <DangerZoneView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
