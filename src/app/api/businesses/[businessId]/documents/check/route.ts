import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { existingPapers } from "../../../../../../modules/documents/existing-papers";
import { can } from "../../../../../../modules/permissions/authorize";
import { getPersistenceContext } from "../../../../../../modules/persistence/repository-factory";
import { authenticatedRateLimitResponse } from "../../../../../../modules/security/authenticated-rate-limit";
import { requireBusinessOperational } from "../../../../../../modules/tenancy/business-lifecycle-service";
import { resolveOnboardingActor } from "../../../../../../modules/tenancy/business-service";
import { createTenantContext } from "../../../../../../modules/tenancy/tenant-context";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };
const NO_STORE = { "Cache-Control": "private, no-store" };
const requestSchema = z.object({ checksums: z.array(z.string().regex(/^[0-9a-f]{64}$/)).min(1).max(100) }).strict();
const refused = (code: string, message: string, status: number) => NextResponse.json({ error: { code, message } }, { status, headers: NO_STORE });

/** LH-082: which of these files, by their SHA-256, the business already has, so the screen says it before sending them. */
export async function POST(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return refused("IDENTITY_REQUIRED", "Sign in is required.", 401);
  const limited = await authenticatedRateLimitResponse("documents-check", request, identity);
  if (limited) return limited;
  const businessId = (await context.params).businessId as BusinessId;
  const persistence = getPersistenceContext();
  const tenancy = persistence.tenancyRepository;
  try {
    const membership = await createTenantContext(tenancy).getMembership(await resolveOnboardingActor(tenancy, identity), businessId);
    if (membership?.status !== "active" || !membership.isActive) return refused("BUSINESS_ACCESS_DENIED", "Business access denied.", 403);
    if (!can(membership.role, "edit_finance")) return refused("INSUFFICIENT_CAPABILITY", "Your role cannot change this.", 403);
    await requireBusinessOperational(tenancy, businessId);
  } catch {
    return refused("BUSINESS_ACCESS_DENIED", "Business access denied.", 403);
  }
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refused("INVALID_REQUEST", "Send between 1 and 100 SHA-256 checksums.", 400);
  try {
    const duplicates = await existingPapers(businessId, [...new Set(parsed.data.checksums)], { documentRepository: persistence.documentRepository, invoices: persistence.invoiceRepository, readings: persistence.statementReadingRepository });
    return NextResponse.json({ duplicates }, { headers: NO_STORE });
  } catch {
    return refused("DOCUMENT_CHECK_FAILED", "The documents could not be checked.", 500);
  }
}
