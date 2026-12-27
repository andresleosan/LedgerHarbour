import { inflateSync } from "node:zlib";

/** What all the compressed object streams of one PDF may inflate to, so a crafted file cannot exhaust memory. */
const INFLATE_BUDGET_BYTES = 64 * 1024 * 1024;
/** More object streams than any statement has: past this the file is refused, so a crafted one cannot hold the server. */
const MAX_OBJECT_STREAMS = 1000;
/** The same for a table of contents, entry by entry. */
const MAX_CONTENTS_ENTRIES = 20_000;
/** The dictionary of an object stream is short: no more than this is read on each side of the mark that finds it. */
const DICTIONARY_REACH = 500;

const PAGE = /\/Type[\0\s]*\/Page(?![A-Za-z0-9])/g;
/** What only a page has, should it not say its type. A note's /Contents is a string. */
const PAGE_CONTENT = /\/Contents[\0\s]*[\d[]/g;
const KIDS = /\/Kids(?![A-Za-z0-9])[\0\s]*(\[[\0\s\dR]*\])?/g;
/** What a name tree and a form also list in /Kids, which is no page. */
const NOT_A_PAGE = /\/Limits(?![A-Za-z0-9])|\/Subtype[\0\s]*\/Widget/g;
/** No generator writes these: a comment after a name the count goes by, or a type kept in another object. */
const ODD = /\/(?:Type|Kids|Contents)[\0\s]*%|\/Type[\0\s]+\d/;
const ESCAPED_NAME = /\/[^\0\s()<>[\]{}/%]*#[0-9a-f]{2}[^\0\s()<>[\]{}/%]*/gi;
const COUNTED_NAMES = new Set(["/Type", "/Page", "/Kids", "/Contents", "/ObjStm", "/First"]);
const unescaped = (name: string) => name.replace(/#([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));

/** An object stream by its type, or by a key only one has with a number: some readers do not ask for the type. */
const OBJECT_STREAM = /\/ObjStm|\/First(?![A-Za-z0-9])/g;
const FIRST_NUMBER = /^\/First[\0\s]+\d+(?!\d|[\0\s]+\d+[\0\s]+R)/;
const STREAM_NAMES = new Set(["/Type", "/ObjStm", "/N", "/First", "/Length", "/Filter", "/FlateDecode", "/Extends"]);
const FLATE_ONLY = /\/Filter[\0\s]*(?:\/FlateDecode|\[[\0\s]*\/FlateDecode[\0\s]*\])/;

/**
 * LH-080: the pages of a PDF, without a PDF library. Every page object says /Type /Page, either as written in the file or
 * inside a Flate-compressed object stream. Old versions an edited PDF keeps are counted too, so it can only count too many.
 * It takes only what PDF generators write; for anything else it is null, and the caller refuses rather than guesses.
 * ponytail: this bounds the cost of a read, it is no PDF parser. LH-080 says what a crafted file can still hide; the daily read
 * limit bounds what such a file costs.
 */
export function countPdfPages(bytes: Uint8Array): number | null {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  const found: Found = { pages: 0, kids: new Set(), trees: 0, others: 0 };
  if (!look(text, found)) return null;
  let budget = INFLATE_BUDGET_BYTES;
  let streams = 0;
  let entries = 0;
  let read = 0;
  for (const mark of text.matchAll(OBJECT_STREAM)) {
    if (mark.index < read) continue; // the other mark of the same dictionary
    const [left, right] = [text.slice(Math.max(0, mark.index - DICTIONARY_REACH), mark.index), text.slice(mark.index, mark.index + DICTIONARY_REACH)];
    if (mark[0] === "/First" && !FIRST_NUMBER.test(right)) {
      if (++entries > MAX_CONTENTS_ENTRIES) return null;
      // An entry of the table of contents points to its first child, and is no stream.
      const [rest] = right.split("endobj", 1);
      if (/>>[\0\s]*stream/.test(rest) && /\/N(?![A-Za-z0-9])/.test(left.slice(left.lastIndexOf("obj") + 1) + rest)) return null;
      continue;
    }
    const before = /obj[\0\s]*<<([^%()<>]*)$/.exec(left);
    const after = /^([^%()<>]*)>>[\0\s]*stream\r?\n/.exec(right);
    if (!before || !after || ++streams > MAX_OBJECT_STREAMS) return null;
    const dictionary = before[1] + after[1];
    const names = dictionary.match(/\/[^\0\s[\]{}/]*/g) ?? [];
    if (new Set(names).size < names.length || !names.every((name) => STREAM_NAMES.has(name)) || !FLATE_ONLY.test(dictionary) || budget < 1) return null;
    read = mark.index + after[0].length;
    try {
      // The compressed data says where it ends, so neither /Length nor "endstream" is trusted.
      const inflated = inflateSync(bytes.subarray(read), { maxOutputLength: budget });
      budget -= inflated.byteLength;
      if (!look(inflated.toString("latin1"), found)) return null;
    } catch {
      return null;
    }
  }
  // What the page tree lists and is no tree itself is a page, also when it does not say so. The root is on no list.
  return Math.max(found.pages, found.trees && found.kids.size - found.others - found.trees + 1);
}

interface Found { pages: number; kids: Set<number>; trees: number; others: number }

/** Adds what one text of the file holds. False when it is not written as generators do, or a page is listed twice. */
function look(text: string, found: Found): boolean {
  if (ODD.test(text)) return false;
  for (const [name] of text.matchAll(ESCAPED_NAME)) if (COUNTED_NAMES.has(unescaped(name))) return false;
  for (const [, list] of text.matchAll(KIDS)) {
    if (list === undefined) return false;
    // "3 0 R" each, word by word: one pattern for the three would read a very long number again from each of its digits.
    let place = 0;
    for (const [word] of list.matchAll(/[\dR]+/g)) {
      if (place === 2 ? word !== "R" : !/^\d{1,10}$/.test(word)) return false;
      if (place === 0) {
        const id = Number(word);
        if (found.kids.has(id)) return false;
        found.kids.add(id);
      }
      place = (place + 1) % 3;
    }
    if (place !== 0) return false;
    if (/\d/.test(list)) found.trees += 1; // an empty list makes no tree of a page
  }
  found.others += text.match(NOT_A_PAGE)?.length ?? 0;
  found.pages += Math.max(text.match(PAGE)?.length ?? 0, text.match(PAGE_CONTENT)?.length ?? 0);
  return true;
}
