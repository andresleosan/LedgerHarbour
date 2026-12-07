import { viewerCanEdit } from "../_money/viewer-access";
import { BankClient } from "./BankClient";

export default async function BankPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const canEdit = await viewerCanEdit(businessId);
  return <BankClient businessId={businessId} canEdit={canEdit} />;
}
