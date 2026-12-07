import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { FILING_INPUT_KEYS, listFilingInputs, saveFilingInput } from "../../../../../../modules/filings/inputs";
import { filingErrorResponse, identityRequired, readJsonBody } from "../../../../../../modules/filings/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };
const MAX_JSON_LENGTH = 20_000;

/** What the owner has told the packs for a financial year (`?yearId=`). */
export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    return NextResponse.json({ inputs: await listFilingInputs((await context.params).businessId as BusinessId, new URL(request.url).searchParams.get("yearId") ?? "", actor) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}

/** `{ yearId, key, value }`: saves one input of a year. Only the keys the packs read are accepted. */
export async function PUT(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const body = await readJsonBody(request);
  const bad = typeof body.yearId !== "string" || typeof body.key !== "string" || !(FILING_INPUT_KEYS as readonly string[]).includes(body.key) || body.value === undefined || JSON.stringify(body.value).length > MAX_JSON_LENGTH;
  if (bad) return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "The request could not be completed." } }, { status: 400 });
  try {
    await saveFilingInput((await context.params).businessId as BusinessId, body.yearId as string, body.key as string, body.value, actor);
    return NextResponse.json({ saved: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}
