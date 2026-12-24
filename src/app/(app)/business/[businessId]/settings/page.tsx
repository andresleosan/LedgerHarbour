import SettingsList from "./SettingsList";

export default async function SettingsPage({ params }: { params: Promise<{ businessId: string }> }) {
  return <SettingsList businessId={(await params).businessId} />;
}
