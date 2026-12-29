import { loadPageAccess } from "./_lib/page-access";
import SettingsList from "./SettingsList";

export default async function SettingsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <SettingsList businessId={businessId} canManagePeople={(await loadPageAccess(businessId))?.canManagePeople ?? false} />;
}
