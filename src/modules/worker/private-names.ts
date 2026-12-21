import { createHash } from "node:crypto";

import type { BusinessId, UserId } from "../tenancy/types";

/**
 * LH-082 (security review A1, M2): what the app adds to a hybrid line proposal so the reader's masking has a second net.
 *
 * - `readerScope`: a stable, opaque hash of the business id. The reader keeps its external cache and pending queries apart
 *   per scope, so an answer for one business never serves another. The id itself never reaches the reader's folders.
 * - `businessPrivateNames`: the names the masking must never let out, from what the repositories already hold and can
 *   give cheaply: the business's name, its members' names as far as their e-mail shows them, and its contacts that look
 *   like people (a company marker such as LTD or SL in the name means a business, whose name is the useful clue).
 */
export function readerScope(businessId: string): string {
  return createHash("sha256").update(`ledgerharbour:reader-scope:${businessId}`).digest("hex").slice(0, 32);
}

export const MAX_PRIVATE_NAMES = 50;

const COMPANY_WORDS = new Set([
  "ltd", "limited", "plc", "llp", "llc", "inc", "co", "corp", "company", "sl", "slu", "sa", "sau", "sc", "cb", "sll",
  "gmbh", "ag", "bv", "nv", "srl", "spa", "sarl", "group", "grupo", "holdings", "trust", "partners", "services", "stores",
]);

/** A contact's name is taken for a person's when no word of it marks a company. */
export function looksLikePerson(name: string): boolean {
  const words = name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\./g, "").split(/[^\p{L}&]+/u).filter(Boolean);
  return words.length > 0 && !words.some((word) => COMPANY_WORDS.has(word));
}

/** "jane.doe+bank@example.test" → "jane doe"; null when the local part does not read as a name. */
export function nameFromEmail(email: string): string | null {
  const local = email.split("@", 1)[0]?.split("+", 1)[0] ?? "";
  const parts = local.split(/[._-]+/).filter((part) => /^\p{L}{2,}$/u.test(part));
  return parts.length >= 2 ? parts.join(" ") : null;
}

export interface PrivateNameSources {
  findBusiness(businessId: BusinessId): Promise<{ name: string } | null>;
  listMemberships(businessId: BusinessId): Promise<Array<{ userId: UserId; isActive: boolean }>>;
  findUserById?(userId: UserId): Promise<{ email: string } | null>;
  listContacts(businessId: BusinessId): Promise<Array<{ name: string; isActive: boolean; mergedIntoId: string | null }>>;
}

/** Up to MAX_PRIVATE_NAMES names, each 2-120 characters, business first. A source that fails is skipped, not fatal. */
export async function businessPrivateNames(businessId: string, sources: PrivateNameSources): Promise<string[]> {
  const id = businessId as BusinessId;
  const names: string[] = [];
  const add = (value: string | null | undefined) => {
    const name = value?.trim().replace(/\s+/g, " ").slice(0, 120);
    if (name && name.length >= 2 && !names.some((known) => known.toLowerCase() === name.toLowerCase())) names.push(name);
  };
  add((await sources.findBusiness(id).catch(() => null))?.name);
  const members = await sources.listMemberships(id).catch(() => []);
  for (const member of members.filter((m) => m.isActive)) {
    const user = await sources.findUserById?.(member.userId).catch(() => null);
    if (user) add(nameFromEmail(user.email));
  }
  const contacts = await sources.listContacts(id).catch(() => []);
  for (const contact of contacts) if (contact.isActive && !contact.mergedIntoId && looksLikePerson(contact.name)) add(contact.name);
  return names.slice(0, MAX_PRIVATE_NAMES);
}
