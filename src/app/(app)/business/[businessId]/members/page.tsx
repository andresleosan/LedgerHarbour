import { loadPageAccess } from "../settings/_lib/page-access";
import JoinRequestsView from "./JoinRequestsView";

export default async function MembersPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <JoinRequestsView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
