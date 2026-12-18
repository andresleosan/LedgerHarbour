import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { createMoneyAccount, listMoneyAccounts } from "../../../../../modules/accounting/money-service";
import { MONEY_ACCOUNT_KINDS } from "../../../../../modules/accounting/money-repository";
import { identityRequired, invalidMoneyRequest, moneyDependencies, moneyErrorResponse, readJson } from "../../../../../modules/accounting/money-route-support";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { maskedAccountNumber } from "../../../../../modules/bank/account-details";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { refuseReadOnlyMember } from "../../../../../modules/permissions/read-only-guard";
import { ensureStandardHeadings } from "../../../../../modules/ledger/standard-headings";

type RouteContext = { params: Promise<{ businessId: string }> };

const createSchema = z.object({ name: z.string(), kind: z.enum(MONEY_ACCOUNT_KINDS), sheetName: z.string().nullable().optional(), locale: z.enum(["en", "es"]).optional() }).strict();

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const yearId = new URL(request.url).searchParams.get("yearId") ?? undefined;
  try {
    const businessId = (await context.params).businessId as BusinessId;
    const accounts = await listMoneyAccounts(businessId, { yearId }, actor, moneyDependencies());
    // LH-080: once access is checked, the bank and the mask of the number a statement filled in; never the encrypted number.
    const details = new Map((await getPersistenceContext().accountDetailsRepository.list(businessId)).map((entry) => [entry.accountId, entry]));
    return NextResponse.json(accounts.map((account) => ({
      ...account,
      bankName: details.get(account.id)?.bankName ?? null,
      accountNumberMasked: maskedAccountNumber(details.get(account.id)?.accountNumberEncrypted ?? null),
    })));
  } catch (error) { return moneyErrorResponse(error); }
}

export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? createSchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  const { locale, ...input } = parsed.data;
  const businessId = (await context.params).businessId as BusinessId;
  try {
    const account = await createMoneyAccount(businessId, input, actor, moneyDependencies());
    // ponytail: best effort. Without a workbook the first account brings the standard categories; if this fails,
    // the empty states offer the same action, so the account is not refused for it.
    await ensureStandardHeadings(businessId, locale ?? "en", actor).catch(() => undefined);
    return NextResponse.json(account, { status: 201 });
  } catch (error) { return moneyErrorResponse(error); }
}
