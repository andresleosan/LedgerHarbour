import { readTaxDates } from "@/modules/filings/load-tax-dates";

import FilingsClient from "./FilingsClient";

export default async function FilingsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <FilingsClient businessId={businessId} answer={await readTaxDates(businessId)} />;
}
