import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { listDistributionRecords, recordDistribution, VOUCHER_NOTICE } from "../../../../../../modules/filings/distributions";
import { filingErrorResponse, identityRequired, readJsonBody } from "../../../../../../modules/filings/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** FIL-6: the distributions on record (`?from=&to=` optional), with the notice that a voucher is required. */
export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const query = new URL(request.url).searchParams;
  const from = query.get("from");
  const to = query.get("to");
  try {
    const distributions = await listDistributionRecords((await context.params).businessId as BusinessId, actor, from && to ? { from, to } : undefined);
    return NextResponse.json({ distributions, notice: VOUCHER_NOTICE }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}

/** `{ date, shareholderName, amountPence, voucherDocumentId?, notes? }`: records one; the same one twice leaves one. */
export async function POST(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const body = await readJsonBody(request);
  try {
    const distribution = await recordDistribution((await context.params).businessId as BusinessId, actor, {
      date: body.date as string, shareholderName: body.shareholderName as string, amountPence: body.amountPence as number,
      voucherDocumentId: body.voucherDocumentId as string | undefined, notes: body.notes as string | undefined,
    });
    return NextResponse.json({ distribution, notice: VOUCHER_NOTICE }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}
