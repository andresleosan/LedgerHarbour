import { inflateSync } from "node:zlib";

const PAGE = /\/Type\s*\/Page(?![A-Za-z0-9])/g;
const FLATE_ONLY = /\/Filter\s*(?:\/FlateDecode|\[\s*\/FlateDecode\s*\])/;
/** What all the compressed object streams of one PDF may inflate to, so a crafted file cannot exhaust memory. */
const INFLATE_BUDGET_BYTES = 64 * 1024 * 1024;
/** More object streams than any statement has: past this the file is refused, so a crafted one cannot hold the server. */
const MAX_OBJECT_STREAMS = 1000;

const count = (text: string) => text.match(PAGE)?.length ?? 0;

/**
 * LH-080: the pages of a PDF, without a PDF library. Every page object says /Type /Page, either as written in the file or
 * inside a Flate-compressed object stream. Old versions an edited PDF keeps are counted too, so it can only count too many.
 * Null when it cannot look everywhere (an object stream it cannot open): the caller refuses rather than guesses.
 * ponytail: a file that spells /Page with name escapes is not seen; the daily read limit bounds what such a file costs.
 */
export function countPdfPages(bytes: Uint8Array): number | null {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  let pages = count(text);
  let budget = INFLATE_BUDGET_BYTES;
  let streams = 0;
  // One pass: each object stream must start after the previous one ended, and the next search starts there too.
  for (let from = 0, at = text.indexOf("/ObjStm"); at !== -1; at = text.indexOf("/ObjStm", from)) {
    if (++streams > MAX_OBJECT_STREAMS) return null;
    const objectStart = text.lastIndexOf(" obj", at);
    const keyword = /stream\r?\n/g;
    keyword.lastIndex = at;
    const open = keyword.exec(text);
    const end = open ? text.indexOf("endstream", keyword.lastIndex) : -1;
    if (objectStart < from || !open || end === -1) return null;
    // Another /ObjStm before this one ends: a stream with no endstream of its own would hide that one, so refuse.
    const next = text.indexOf("/ObjStm", at + 7);
    if (next !== -1 && next < end) return null;
    from = end + "endstream".length;
    const dictionary = text.slice(objectStart, open.index);
    // An object stream with no filter is plain text: the scan of the whole file already counted its pages.
    if (!dictionary.includes("/Filter")) continue;
    if (!FLATE_ONLY.test(dictionary) || dictionary.includes("/DecodeParms") || budget < 1) return null;
    try {
      const inflated = inflateSync(bytes.subarray(keyword.lastIndex, end), { maxOutputLength: budget });
      budget -= inflated.byteLength;
      pages += count(inflated.toString("latin1"));
    } catch {
      return null;
    }
  }
  return pages;
}
