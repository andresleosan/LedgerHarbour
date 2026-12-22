import { createHash } from "node:crypto";

import type { PersistenceContext } from "../persistence/repository-factory";
import type { BusinessId, UserId } from "../tenancy/types";
import { LINE_PRIVATE_NAMES_MAX } from "./contract";

/**
 * LH-082 (security review A1, M2): what the app adds to a hybrid job so the reader's masking has a second net.
 *
 * - `readerScope`: a stable, opaque hash of the business id. The reader keeps its external cache and pending queries apart
 *   per scope, so an answer for one business never serves another. The id itself never reaches the reader's folders.
 * - `businessPrivateNames`: the names the masking must never let out, from what the repositories already hold and can
 *   give cheaply: the business's name, its members' names (their account's and what their e-mail shows), and its contacts that look
 *   like people (`looksLikePerson`; the name of a shop or a company is the useful clue).
 */
export function readerScope(businessId: string): string {
  return createHash("sha256").update(`ledgerharbour:reader-scope:${businessId}`).digest("hex").slice(0, 32);
}

const words = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/).filter(Boolean));

/** A legal form or a word only a company carries, anywhere after the first word. */
const COMPANY_WORDS = words(`
  ltd limited plc llp llc inc corp company slu sau sll gmbh srl sarl group grupo holdings trust partners
`);
/** Legal forms that are also somebody's initials ("S.A. Penhallow"): they only count as the last word. */
const SHORT_COMPANY_WORDS = words("co sl sa sc cb ag bv nv spa");

/** What a shop or a supplier does. Words that are common surnames too (Baker, Mason, Power, Post, Parish, Price) are left out. */
const TRADE_WORDS = words(`
  electricity electric electrical gas water energy telecom telecoms broadband mobile internet insurance assurance bank banking
  finance accounting accountants restaurant cafe bakery pharmacy supermarket supermarkets grocery groceries foods hotel garage
  motors taxis airlines airways airport ferries parking petrol fuel fuels plumbing heating roofing scaffolding cleaning laundry
  gardening landscaping catering wholesale supplies suppliers hardware software hosting media studio studios printing design
  designs consulting consultancy construction builders property properties lettings rentals hire logistics courier couriers
  delivery transport shipping freight storage shop store stores service services solutions systems technology technologies
  school college university hospital clinic dental veterinary council government office
  electricidad electrica agua aguas seguros banco restaurante cafeteria panaderia carniceria farmacia supermercado supermercados
  ferreteria taller talleres gasolinera limpieza limpiezas fontaneria construcciones reformas transportes suministros servicios
  tienda papeleria peluqueria lavanderia asesoria gestoria inmobiliaria telefonia ayuntamiento colegio universidad clinica
  muebles almacenes distribuciones mensajeria
`);
/** Words that are nobody's name: they neither make a person nor a shop. */
const NEUTRAL_WORDS = words("the of and for jersey guernsey uk british national international online www el la los las de del y e");

const TITLES = words("mr mrs ms miss mx dr sr sra srta don dona");
/** Common given names: one alone, or beside a trade ("Maria Cleaning"), may well be a person. */
const GIVEN_NAMES = words(`
  adam alan alex alice amy andrew angela anna anne anthony barbara ben brian carol charles charlotte chris christine christopher
  claire daniel david deborah diana donna edward elizabeth emily emma eric frank gary george grace hannah harry helen henry jack
  james jane janet jason jean jennifer jessica joan joe john jonathan joseph julia julie karen kate kevin laura liam linda lisa
  louise lucy margaret mark martin mary matthew michael michelle nicholas nicola olivia oliver patricia patrick paul peter philip
  rachel rebecca richard robert roger rose ruth ryan sam samuel sandra sarah scott sean sharon simon sophie stephen steven stuart
  susan thomas tim tom victoria william
  alberto alejandro ana andrea angel antonio beatriz carlos carmen cristina diego elena enrique fernando francisco gloria
  ignacio isabel javier jesus jorge jose josefa juan julio laura lucia luis manuel maria marta miguel monica nuria pablo pedro
  pilar rafael ramon raquel raul ricardo roberto rocio rosa sergio silvia sofia teresa vicente
  joao joana fatima filipe goncalo ines paulo rui tiago agnieszka ewa jan katarzyna krzysztof magdalena marek pawel piotr tomasz
`);

/** The words of a name, lower case and without accents; "S.L." is one word, "O.Penhallow" two, and "Sainsbury's" one. */
function nameWords(name: string): string[] {
  return name.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/['’]s(?!\p{L})/gu, "")
    .replace(/\.(?:com|net|org|co\.uk|co|es|je|gg|io)(?![\p{L}.])/gu, " ")
    .replace(/(?<!\p{L})\p{L}(?:\.\p{L})+(?!\p{L})/gu, (initials) => initials.replace(/\./g, ""))
    .replace(/(?<=\p{L}{3})&(?=\p{L}{3})/gu, " ")
    .split(/[^\p{L}&]+/u)
    .filter((word) => /\p{L}/u.test(word));
}

/**
 * Whether a contact's name is taken for a person's, and so hidden. Shops, companies and services stay visible, because their
 * names are what the outside model works with: a legal form, a trade beside at most one other word ("Jersey Electricity") or
 * a lone word that is no given name ("Netflix"). Anything else is a person: hiding a shop costs a clue, the other way round
 * lets somebody's name out. So "Odile Penhallow Plumbing" is hidden, and so is a brand of two plain words.
 */
export function looksLikePerson(name: string): boolean {
  const all = nameWords(name);
  if (all.length === 0) return false;
  if (all.some((word, i) => i > 0 && (COMPANY_WORDS.has(word) || (i === all.length - 1 && SHORT_COMPANY_WORDS.has(word))))) return false;
  if (all.some((word) => TITLES.has(word))) return true;
  const own = all.filter((word) => !TRADE_WORDS.has(word) && !NEUTRAL_WORDS.has(word));
  if (own.length !== 1) return own.length > 1;
  // A script without spaces writes a whole name as one word.
  return GIVEN_NAMES.has(own[0]) || /[^\p{Script=Latin}&]/u.test(own[0]);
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
  findUserById?(userId: UserId): Promise<{ email: string; displayName?: string } | null>;
  listContacts(businessId: BusinessId): Promise<Array<{ name: string; isActive: boolean; mergedIntoId: string | null }>>;
}

/** An account's own name; null when it only repeats an e-mail such as info@, which is a word and nobody's name. */
function nameFromAccount(user: { email: string; displayName?: string }): string | null {
  const name = user.displayName?.trim();
  if (!name) return null;
  const isLocalPart = name.toLowerCase() === user.email.split("@", 1)[0].toLowerCase();
  return isLocalPart && !looksLikePerson(name) ? null : name;
}

/** A contact that names somebody outright, by a title or a given name; the others are people only because it cannot be told. */
const namesSomebody = (name: string) => nameWords(name).some((word) => TITLES.has(word) || GIVEN_NAMES.has(word));

/** The sources of the running app. */
export function privateNameSources({ tenancyRepository, purchasesRepository }: Pick<PersistenceContext, "tenancyRepository" | "purchasesRepository">): PrivateNameSources {
  return {
    findBusiness: (id) => tenancyRepository.findBusiness(id),
    listMemberships: (id) => tenancyRepository.listMemberships(id),
    findUserById: tenancyRepository.findUserById ? (id) => tenancyRepository.findUserById!(id) : undefined,
    listContacts: (id) => purchasesRepository.listContacts(id),
  };
}

/**
 * The names, each 2-120 characters: the business, its members, then its contacts, the surest people first. For a line, at
 * most LINE_PRIVATE_NAMES_MAX, and a source that fails is skipped. `strict` gives every name or throws, for a caller that
 * would rather keep everything local than send a text with a name missing from the list.
 */
export async function businessPrivateNames(businessId: string, sources: PrivateNameSources, { strict = false }: { strict?: boolean } = {}): Promise<string[]> {
  const id = businessId as BusinessId;
  const orElse = <T>(fallback: T) => (error: unknown): T => {
    if (strict) throw error;
    return fallback;
  };
  const names: string[] = [];
  const add = (value: string | null | undefined) => {
    const name = value?.trim().replace(/\s+/g, " ").slice(0, 120);
    if (name && name.length >= 2 && !names.some((known) => known.toLowerCase() === name.toLowerCase())) names.push(name);
  };
  add((await sources.findBusiness(id).catch(orElse(null)))?.name);
  const members = await sources.listMemberships(id).catch(orElse([]));
  for (const member of members.filter((m) => m.isActive)) {
    const user = await sources.findUserById?.(member.userId).catch(orElse(null));
    if (user) {
      add(nameFromAccount(user));
      add(nameFromEmail(user.email));
    }
  }
  const contacts = await sources.listContacts(id).catch(orElse([]));
  const people = contacts.filter((contact) => contact.isActive && !contact.mergedIntoId && looksLikePerson(contact.name)).map((contact) => contact.name);
  for (const name of [...people.filter(namesSomebody), ...people.filter((person) => !namesSomebody(person))]) add(name);
  return strict ? names : names.slice(0, LINE_PRIVATE_NAMES_MAX);
}
