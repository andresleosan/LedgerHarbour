import { z } from "zod";

import { MAX_PENCE } from "../accounting/money";
import { isIsoDate } from "../shared/iso-date";

const pence = z.number().int().min(0).max(MAX_PENCE);
const isoDate = z.union([z.string().refine(isIsoDate), z.literal("")]);
const text = (max: number) => z.string().trim().max(max);
const names = z.array(text(200)).max(100);

/**
 * What each pack may ask the owner for, as strict shapes: an unknown field, a wrong type or an oversized value is refused
 * before anything is stored. Key names are those of `FILING_INPUT_KEYS`.
 */
export const INPUT_SCHEMAS = {
  class2_contributions: z.strictObject({ standardPence: pence, additionalPence: pence }),
  trading_details: z.strictObject({ natureOfBusiness: text(500).optional(), tradingAddress: text(500).optional() }),
  assessment: z.strictObject({ firstPaymentPence: pence.nullable().optional(), secondPaymentPence: pence.nullable().optional(), balancePence: pence.nullable().optional() }),
  partners: z.strictObject({ partners: z.array(z.strictObject({ name: text(200).min(1), shareBasisPoints: z.number().int().min(0).max(10_000) })).max(50) }),
  company_accounts: z.strictObject({ signingDirector: text(200).optional(), approvalDate: isoDate.optional(), accountingPrinciples: text(2000).optional() }),
  corporate_return: z.strictObject({ sicCode: text(20).optional(), signedAccountsDocumentId: text(100).optional(), computationDocumentId: text(100).optional() }),
  benefits_in_kind: z.array(z.strictObject({
    employeeId: text(100).min(1),
    kind: z.enum(["company_car", "private_medical", "accommodation", "loan", "other"]),
    description: text(500).optional(),
    valuePence: pence,
  })).max(500),
  manpower_owners: z.array(z.strictObject({
    name: text(200).min(1),
    /** An identifier: encrypted before it is stored, shown masked. */
    socialSecurityNumber: z.string().max(300),
    residentialStatus: text(100),
    over25Hours: z.boolean(),
  })).max(20),
  annual_confirmation: z.strictObject({
    registeredOffice: text(500).optional(),
    directors: names.optional(),
    secretary: text(200).optional(),
    beneficialOwners: names.optional(),
    members: names.optional(),
    lastReviewedOn: isoDate.optional(),
  }),
} as const;

export type InputKey = keyof typeof INPUT_SCHEMAS;

export function isInputKey(key: string): key is InputKey {
  return Object.hasOwn(INPUT_SCHEMAS, key);
}
