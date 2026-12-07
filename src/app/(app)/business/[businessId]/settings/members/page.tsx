import { loadPageAccess } from "../_lib/page-access";
import MembersView from "./MembersView";

export default async function MembersPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <MembersView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
