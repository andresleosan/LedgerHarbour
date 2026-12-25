import { NextResponse } from "next/server";
import { z } from "zod";

import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../../modules/accounting/money-route-support";
import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { askAboutWaitingLines } from "../../../../../../../modules/bank/auto-classify";
import { confirmStatementReading } from "../../../../../../../modules/bank/statement-pdf";
import { ensureStandardHeadings } from "../../../../../../../modules/ledger/standard-headings";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { statementPdfDependencies, statementPdfErrorResponse } from "../../support";

type RouteContext = { params: Promise<{ businessId: string; readingId: string }> };

const locale = z.enum(["en", "es"]).optional();
/** The account begins with what the statement says, when it has nothing said yet. */
const setOpening = z.boolean().optional();
const bodySchema = z.union([
  z.object({ accountId: z.string().min(1).max(200), locale, setOpening }).strict(),
  z.object({ newAccountName: z.string().trim().min(1).max(100), locale, setOpening }).strict(),
]);

/** LH-080: imports a reading that adds up into the chosen account or a new one. */
export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const identity = await getCurrentIdentity();
  if (!identity) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  const { locale: language, ...choice } = parsed.data;
  const { businessId, readingId } = await context.params;
  try {
    const confirmed = await confirmStatementReading(businessId as BusinessId, readingId, choice, identity, statementPdfDependencies());
    // ponytail: best effort, as when an account is added by hand: a first account brings the standard categories.
    if (confirmed.accountCreated) {
      await ensureStandardHeadings(businessId as BusinessId, language ?? "en", identity).catch(() => undefined);
      // The reader could not be asked about the lines while there was no category to choose.
      await askAboutWaitingLines(businessId as BusinessId, identity, { ...statementPdfDependencies(), locale: language }).catch(() => undefined);
    }
    return NextResponse.json(confirmed);
  } catch (error) { return statementPdfErrorResponse(error); }
}
