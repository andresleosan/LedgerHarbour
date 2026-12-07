import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { filingErrorResponse, identityRequired } from "../../../../../modules/filings/route-support";
import { listFilings } from "../../../../../modules/filings/service";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The obligations due in `?from=&to=` (at most 36 months) that a pack prepares, each with its latest pack. */
export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const query = new URL(request.url).searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const from = query.get("from") ?? `${Number(today.slice(0, 4)) - 1}-01-01`;
  const to = query.get("to") ?? `${Number(today.slice(0, 4)) + 1}-12-31`;
  if (!ISO.test(from) || !ISO.test(to)) return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "Dates must look like 2026-01-31." } }, { status: 400 });
  try {
    return NextResponse.json({ rows: await listFilings((await context.params).businessId as BusinessId, actor, { from, to }) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}
