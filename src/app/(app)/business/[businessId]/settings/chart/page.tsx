import { loadPageAccess } from "../_lib/page-access";
import ChartView from "./ChartView";

export default async function ChartSettingsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <ChartView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
