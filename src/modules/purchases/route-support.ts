import { NextResponse } from "next/server";

import { InvoiceError, invoiceErrorStatus } from "../invoices/invoice-service";
import { AuthorizationError } from "../permissions/authorize";
import { getPersistenceContext } from "../persistence/repository-factory";
import type { PurchasesDependencies } from "./purchases-service";
import { PurchasesError } from "./repository";

/** The runtime's repositories for the purchases services. */
export function purchasesDependencies(): PurchasesDependencies {
  const persistence = getPersistenceContext();
  return {
    tenancyRepository: persistence.tenancyRepository,
    documentRepository: persistence.documentRepository,
    invoices: persistence.invoiceRepository,
    codings: persistence.invoiceCodingRepository,
    headings: persistence.headingRepository,
    money: persistence.moneyRepository,
    ledger: persistence.ledgerStore,
    purchases: persistence.purchasesRepository,
    profileReader: persistence.profileReader,
    transaction: persistence.transaction,
  };
}

const purchasesStatus: Record<PurchasesError["code"], number> = {
  CONTACT_NOT_FOUND: 404,
  INVOICE_NOT_FOUND: 404,
  CONTACT_NAME_TAKEN: 409,
  INVALID_MERGE: 409,
  NO_ALLOCATION: 409,
  INVALID_LINES: 400,
  INVALID_CONTACT: 400,
  BUSINESS_ACCESS_DENIED: 403,
  INSUFFICIENT_CAPABILITY: 403,
  INACTIVE_BUSINESS: 403,
};

const purchasesMessages: Record<PurchasesError["code"], string> = {
  CONTACT_NOT_FOUND: "Contact not found.",
  INVOICE_NOT_FOUND: "Invoice not found.",
  CONTACT_NAME_TAKEN: "Another contact already has that name.",
  INVALID_MERGE: "Those contacts cannot be merged.",
  NO_ALLOCATION: "No payment was found for that invoice.",
  INVALID_LINES: "The invoice lines are not valid.",
  INVALID_CONTACT: "The contact details are not valid.",
  BUSINESS_ACCESS_DENIED: "Business access denied.",
  INSUFFICIENT_CAPABILITY: "You do not have permission for this.",
  INACTIVE_BUSINESS: "This business is inactive.",
};

/** A JSON error response that never leaks internals; unknown errors are a plain 500. */
export function purchasesErrorResponse(error: unknown): NextResponse {
  if (error instanceof PurchasesError) {
    return NextResponse.json({ error: { code: error.code, message: purchasesMessages[error.code] } }, { status: purchasesStatus[error.code] });
  }
  if (error instanceof InvoiceError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: invoiceErrorStatus(error.code) });
  if (error instanceof AuthorizationError) return NextResponse.json({ error: { code: "BUSINESS_ACCESS_DENIED", message: "Business access denied." } }, { status: 403 });
  return NextResponse.json({ error: { code: "PURCHASES_FAILED", message: "The request could not be completed." } }, { status: 500 });
}

export const UNAUTHENTICATED = () => NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
