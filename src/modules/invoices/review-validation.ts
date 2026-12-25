import { z } from "zod";

export const MAX_REVIEW_PATCH_BYTES = 64 * 1024;

/** The movement already in the books that paid it, or "none" (InvoicePayment). */
const bankLine = z.string().min(1).max(200).optional();

/** The payment answer in an approval or payment-change request; the service checks the values. */
export const paymentSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("paid"), accountId: z.string().min(1).max(200), paidOn: z.string().max(10), amountDebited: z.string().max(20), bankLine }).strict(),
  z.object({ status: z.literal("unpaid"), bankLine }).strict(),
  z.object({ status: z.literal("paid_privately") }).strict(),
]);
