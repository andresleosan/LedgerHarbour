import { loadPageAccess } from "../_lib/page-access";
import ReaderView from "./ReaderView";

export default async function ReaderPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <ReaderView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
