import { loadPageAccess } from "../settings/_lib/page-access";
import ProjectsView from "./ProjectsView";

export default async function ProjectsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <ProjectsView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
