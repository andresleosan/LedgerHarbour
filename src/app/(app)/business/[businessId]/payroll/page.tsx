import { viewerAccess } from "../sales/viewer-access";
import { PayrollClient } from "./PayrollClient";

export default async function PayrollPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <PayrollClient businessId={businessId} access={await viewerAccess(businessId)} />;
}
