import { inflateSync } from "node:zlib";

/** What all the compressed object streams of one PDF may inflate to, so a crafted file cannot exhaust memory. */
const INFLATE_BUDGET_BYTES = 64 * 1024 * 1024;
/** More object streams than any statement has: past this the file is refused, so a crafted one cannot hold the server. */
const MAX_OBJECT_STREAMS = 1000;
/** The dictionary of an object stream is short: no more than this is read on each side of the mark that finds it. */
const DICTIONARY_REACH = 500;

const PAGE = /\/Type[\0\s]*\/Page(?![A-Za-z0-9])/g;
/** What only a page has, should it not say its type. A note's /Contents is a string. */
const PAGE_CONTENT = /\/Contents[\0\s]*[\d[]/g;
const KIDS = /\/Kids(?![A-Za-z0-9])[\0\s]*(\[[\0\s\dR]*\])?/g;
const REFERENCE = /(\d+)[\0\s]+\d+[\0\s]+R/g;
/** No generator writes these: a comment after a name the count goes by, or a type kept in another object. */
const ODD = /\/(?:Type|Kids|Contents)[\0\s]*%|\/Type[\0\s]+\d/;
const ESCAPED_NAME = /\/[^\0\s()<>[\]{}/%]*#[0-9a-f]{2}[^\0\s()<>[\]{}/%]*/gi;
const COUNTED_NAMES = new Set(["/Type", "/Page", "/Kids", "/Contents", "/ObjStm", "/First"]);
const unescaped = (name: string) => name.replace(/#([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));

/** An object stream by its type, or by the number only one has: some readers do not ask for the type. */
const OBJECT_STREAM = /\/ObjStm|\/First[\0\s]+\d+(?!\d|[\0\s]+\d+[\0\s]+R)/g;
const STREAM_NAMES = new Set(["/Type", "/ObjStm", "/N", "/First", "/Length", "/Filter", "/FlateDecode", "/Extends"]);
const FLATE_ONLY = /\/Filter[\0\s]*(?:\/FlateDecode|\[[\0\s]*\/FlateDecode[\0\s]*\])/;

/**
 * LH-080: the pages of a PDF, without a PDF library. Every page object says /Type /Page, either as written in the file or
 * inside a Flate-compressed object stream. Old versions an edited PDF keeps are counted too, so it can only count too many.
 * It takes only what PDF generators write; for anything else it is null, and the caller refuses rather than guesses.
 * ponytail: this bounds the cost of a read, it is no PDF parser. A blank page that does not say its type is not seen; the daily
 * read limit bounds what such a file costs.
 */
export function countPdfPages(bytes: Uint8Array): number | null {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  const kids = new Set<number>();
  let pages = pagesIn(text, kids);
  let budget = INFLATE_BUDGET_BYTES;
  let streams = 0;
  let read = 0;
  for (const mark of text.matchAll(OBJECT_STREAM)) {
    if (pages === null || ++streams > MAX_OBJECT_STREAMS) return null;
    if (mark.index < read) continue; // the other mark of the same dictionary
    const before = /obj[\0\s]*<<([^%()<>]*)$/.exec(text.slice(Math.max(0, mark.index - DICTIONARY_REACH), mark.index));
    const after = /^([^%()<>]*)>>[\0\s]*stream\r?\n/.exec(text.slice(mark.index, mark.index + DICTIONARY_REACH));
    if (!before || !after) return null;
    const dictionary = before[1] + after[1];
    const names = dictionary.match(/\/[^\0\s[\]{}/]*/g) ?? [];
    if (new Set(names).size < names.length || !names.every((name) => STREAM_NAMES.has(name)) || !FLATE_ONLY.test(dictionary) || budget < 1) return null;
    read = mark.index + after[0].length;
    try {
      // The compressed data says where it ends, so neither /Length nor "endstream" is trusted.
      const inflated = inflateSync(bytes.subarray(read), { maxOutputLength: budget });
      budget -= inflated.byteLength;
      const inside = pagesIn(inflated.toString("latin1"), kids);
      pages = inside === null ? null : pages + inside;
    } catch {
      return null;
    }
  }
  return pages;
}

/** The pages one text holds. `kids` keeps what the page trees of the whole file have listed: twice would show a page twice. */
function pagesIn(text: string, kids: Set<number>): number | null {
  if (ODD.test(text)) return null;
  for (const [name] of text.matchAll(ESCAPED_NAME)) if (COUNTED_NAMES.has(unescaped(name))) return null;
  for (const [, list] of text.matchAll(KIDS)) {
    if (list === undefined) return null;
    for (const [, id] of list.matchAll(REFERENCE)) {
      if (kids.has(Number(id))) return null;
      kids.add(Number(id));
    }
  }
  return Math.max(text.match(PAGE)?.length ?? 0, text.match(PAGE_CONTENT)?.length ?? 0);
}
