import { readTaxDates } from "@/modules/filings/load-tax-dates";

import { viewerAccess } from "../sales/viewer-access";

import GstClient from "./GstClient";

export default async function GstPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const [access, answer] = await Promise.all([viewerAccess(businessId), readTaxDates(businessId)]);
  return <GstClient businessId={businessId} access={access} dates={answer.state === "ready" ? answer.dates : null} />;
}
