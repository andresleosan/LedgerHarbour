import { loadPageAccess } from "../_lib/page-access";
import CurrenciesView from "./CurrenciesView";

export default async function CurrenciesPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <CurrenciesView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
