import { loadPageAccess } from "../_lib/page-access";
import WorkbookView from "./WorkbookView";

export default async function WorkbookPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <WorkbookView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
