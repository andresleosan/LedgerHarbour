import { readOnce } from "@/db/read-once";
import { pendingAccessRequests } from "@/modules/experience/access-requests";
import { readTaxDates } from "@/modules/filings/load-tax-dates";

import { InboxClient } from "./InboxClient";

export default async function InboxPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const [answer, requests] = await readOnce(() => Promise.all([readTaxDates(businessId), pendingAccessRequests(businessId)]));
  return <InboxClient businessId={businessId} answer={answer} requests={requests} />;
}
