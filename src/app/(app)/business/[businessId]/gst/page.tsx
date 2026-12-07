import { viewerAccess } from "../sales/viewer-access";

import GstClient from "./GstClient";

export default async function GstPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <GstClient businessId={businessId} access={await viewerAccess(businessId)} />;
}
