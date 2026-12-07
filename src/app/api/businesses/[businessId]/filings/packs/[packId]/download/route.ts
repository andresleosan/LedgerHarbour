import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../../modules/auth/session";
import { downloadPack } from "../../../../../../../../modules/filings/pack";
import { filingErrorResponse, identityRequired } from "../../../../../../../../modules/filings/route-support";
import type { BusinessId } from "../../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; packId: string }> };

/** The pack as it was generated: `?format=pdf` or `?format=csv`. */
export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const { businessId, packId } = await context.params;
  try {
    const file = await downloadPack(businessId as BusinessId, packId, new URL(request.url).searchParams.get("format") ?? "pdf", actor);
    const body = typeof file.bytes === "string" ? file.bytes : Buffer.from(file.bytes);
    return new NextResponse(body, { headers: { "Content-Type": file.contentType, "Content-Disposition": `attachment; filename="${file.fileName}"`, "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}
