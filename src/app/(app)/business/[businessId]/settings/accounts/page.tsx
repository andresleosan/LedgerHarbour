import { loadPageAccess } from "../_lib/page-access";
import AccountsView from "./AccountsView";

export default async function AccountsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <AccountsView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
