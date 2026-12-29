import { profileDependencies } from "@/modules/profile/dependencies";
import { firstApplicableDay } from "@/modules/profile/service";
import type { BusinessId } from "@/modules/tenancy/types";

import { viewerAccess } from "../sales/viewer-access";
import { PayrollClient } from "./PayrollClient";

export default async function PayrollPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const access = await viewerAccess(businessId);
  // It only softens a word: the page works without it.
  const joinedOn = access.canManagePayroll ? await firstApplicableDay(businessId as BusinessId, profileDependencies()).catch(() => null) : null;
  return <PayrollClient businessId={businessId} access={access} joinedOn={joinedOn} />;
}
