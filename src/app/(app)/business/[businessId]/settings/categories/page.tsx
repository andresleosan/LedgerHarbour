import { loadPageAccess } from "../_lib/page-access";
import CategoriesView from "./CategoriesView";

export default async function CategoriesPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <CategoriesView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
