import { inflateSync } from "node:zlib";

/** What all the compressed object streams of one PDF may inflate to, so a crafted file cannot exhaust memory. */
const INFLATE_BUDGET_BYTES = 64 * 1024 * 1024;
/** More object streams than any statement has: past this the file is refused, so a crafted one cannot hold the server. */
const MAX_OBJECT_STREAMS = 1000;
/** What reading one PDF may cost, in characters. A crafted file can make each object read on to the end of the file. */
const READ_BUDGET = 32 * 1024 * 1024;
/** What a token costs on top of its characters: it takes memory too. */
const TOKEN_COST = 64;
/** Values inside values, and page trees inside page trees. */
const MAX_DEPTH = 64;

/** A file whose pages cannot be counted for certain. */
class Uncountable extends Error {}

/** A name keeps its slash (/Page); a string, true, false and null are null: none of them matters here. */
type Value = string | number | null | Reference | Value[] | Dictionary;
type Dictionary = Map<string, Value>;
class Reference { constructor(readonly id: number) {} }

const codes = (chars: string) => Uint8Array.from({ length: 256 }, (_, code) => Number(chars.includes(String.fromCharCode(code))));
/** By character code: the text is Latin-1, one character for each byte. */
const SPACE = codes("\0\t\n\f\r ");
const DELIMITER = codes("\0\t\n\f\r ()<>[]{}/%");
const [PERCENT, NEWLINE, RETURN, BACKSLASH, OPEN, CLOSE] = Buffer.from("%\n\r\\()", "latin1");
/** One version of an object, as far as a page tree goes. Null is anything that is no part of one, but may be the version that counts. */
type Version = Value[] | { kids?: Value; count?: Value } | null;

/** The largest object number: past it, some readers start again from zero. */
const MAX_OBJECT_NUMBER = 2 ** 31 - 1;
/** The keys the count rests on: said twice in one dictionary, one reader takes the first and another the last. */
const DECIDING_KEYS = new Set(["/Type", "/Kids", "/Pages", "/Root", "/Filter", "/DecodeParms", "/N", "/First"]);

/** Reads PDF values out of one text. `spend` throws once the whole file has cost too much. */
class Reader {
  constructor(private readonly text: string, public at: number, private readonly spend: (cost: number) => void) {}

  /** Past white space and comments. */
  skip(): void {
    const { text, at: start } = this;
    let at = start;
    for (; at < text.length; at += 1) {
      const code = text.charCodeAt(at);
      if (code === PERCENT) while (at + 1 < text.length && text.charCodeAt(at + 1) !== NEWLINE && text.charCodeAt(at + 1) !== RETURN) at += 1;
      else if (!SPACE[code]) break;
    }
    this.at = at;
    this.spend(this.at - start);
  }

  value(depth = 0): Value {
    if (depth > MAX_DEPTH) throw new Uncountable();
    this.skip();
    const { text, at: start } = this;
    const char = text[start];
    let value: Value = null;
    this.at += 1;
    if (char === "<" && text[this.at] === "<") {
      this.at += 1;
      value = dictionaryOf(this.items(">>", depth));
    } else if (char === "[") {
      value = this.items("]", depth);
    } else if (char === "<") {
      const end = text.indexOf(">", this.at);
      this.at = end === -1 ? text.length : end + 1;
      this.spend(this.at - start);
    } else if (char === "(") {
      let at = this.at;
      for (let open = 1; open > 0 && at < text.length; at += 1) {
        const code = text.charCodeAt(at);
        if (code === BACKSLASH) at += 1;
        else if (code === OPEN) open += 1;
        else if (code === CLOSE) open -= 1;
      }
      this.at = at;
      this.spend(this.at - start);
    } else if (char === "/" || !DELIMITER[text.charCodeAt(start)]) {
      while (this.at < text.length && !DELIMITER[text.charCodeAt(this.at)]) this.at += 1;
      this.spend(this.at - start);
      const word = text.slice(start, this.at);
      if (char === "/") value = word.replace(/#([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
      else if (/^[+-]?[\d.]+$/.test(word)) value = Number(word);
      else if (word === "R") value = "R";
      else if (!["true", "false", "null"].includes(word)) throw new Uncountable();
    } else {
      throw new Uncountable();
    }
    this.spend(TOKEN_COST);
    return value;
  }

  /** What stands up to the closing mark. */
  private items(close: string, depth: number): Value[] {
    const items: Value[] = [];
    for (this.skip(); this.at < this.text.length; this.skip()) {
      if (this.text.startsWith(close, this.at)) { this.at += close.length; return items; }
      const item = this.value(depth + 1);
      if (item !== "R") { items.push(item); continue; }
      const [id, generation] = items.splice(-2);
      if (!isCount(id) || !isCount(generation)) throw new Uncountable();
      items.push(new Reference(id));
    }
    throw new Uncountable();
  }
}

function dictionaryOf(items: Value[]): Dictionary {
  const dictionary: Dictionary = new Map();
  // A key that is not a name, or has no value: each reader mends that in its own way.
  if (items.length % 2) throw new Uncountable();
  for (let index = 0; index < items.length; index += 2) {
    const key = items[index];
    if (typeof key !== "string" || (dictionary.has(key) && DECIDING_KEYS.has(key))) throw new Uncountable();
    dictionary.set(key, items[index + 1]);
  }
  return dictionary;
}

const isCount = (value: Value | undefined): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/**
 * LH-080: the pages of a PDF, without a PDF library. It reads every object the file holds, as written in it or inside a
 * Flate-compressed object stream, and takes the larger of two counts: the objects that say they are a page, and what the page
 * tree leads to. Old versions an edited PDF keeps are counted too, so it can only count too many.
 * Null when it cannot look everywhere or two readers could see different things: the caller refuses rather than guesses.
 */
export function countPdfPages(bytes: Uint8Array): number | null {
  try {
    return pagesOf(bytes);
  } catch (error) {
    if (error instanceof Uncountable) return null;
    throw error;
  }
}

function pagesOf(bytes: Uint8Array): number {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  let readBudget = READ_BUDGET;
  let inflateBudget = INFLATE_BUDGET_BYTES;
  let streams = 0;
  let typed = 0;
  const roots = new Set<number>();
  const objects = new Map<number, Version[]>();
  const spend = (cost: number) => { if ((readBudget -= cost) < 0) throw new Uncountable(); };

  const note = (id: number, value: Value) => {
    if (id > MAX_OBJECT_NUMBER) throw new Uncountable();
    const versions = objects.get(id) ?? [];
    objects.set(id, versions);
    versions.push(Array.isArray(value) ? value : value instanceof Map ? { kids: value.get("/Kids"), count: value.get("/Count") } : null);
    if (!(value instanceof Map)) return;
    if (value.get("/Type") === "/Page") typed += 1;
    const pages = value.get("/Pages");
    if (pages instanceof Reference) roots.add(pages.id);
    // A catalog or a page tree written in place, with no object of its own.
    if (pages instanceof Map || value.get("/Root") instanceof Map) throw new Uncountable();
  };

  const objectStream = (dictionary: Dictionary, from: number) => {
    const [amount, first, filter] = [dictionary.get("/N"), dictionary.get("/First"), dictionary.get("/Filter") ?? []];
    const filters = Array.isArray(filter) ? filter : [filter];
    if (++streams > MAX_OBJECT_STREAMS || !isCount(amount) || !isCount(first)) throw new Uncountable();
    if (["/DecodeParms", "/DP", "/F"].some((key) => dictionary.has(key)) || filters.length > 1) throw new Uncountable();
    let content = text;
    let start = from;
    if (filters.length === 1) {
      if (filters[0] !== "/FlateDecode" || inflateBudget < 1) throw new Uncountable();
      let inflated: Buffer;
      // The compressed data says where it ends, so neither /Length nor "endstream" is trusted.
      try { inflated = inflateSync(bytes.subarray(from), { maxOutputLength: inflateBudget }); } catch { throw new Uncountable(); }
      inflateBudget -= inflated.byteLength;
      content = inflated.toString("latin1");
      start = 0;
    }
    const table = new Reader(content, start, spend);
    const body = new Reader(content, start + first, spend);
    for (let index = 0; index < amount; index += 1) {
      const [id, offset] = [table.value(), table.value()];
      if (!isCount(id) || !isCount(offset)) throw new Uncountable();
      // One reader goes by the places in the table, another reads one object after the other: both must find the same.
      body.skip();
      const place = new Reader(content, start + first + offset, spend);
      place.skip();
      if (place.at !== body.at) throw new Uncountable();
      note(id, body.value());
    }
  };

  // Every "obj", also inside a comment, a string or a stream: the file's own index may point anywhere.
  for (const mark of text.matchAll(/obj|trailer/g)) {
    spend(TOKEN_COST);
    if (text.startsWith("end", mark.index - 3)) continue;
    const reader = new Reader(text, mark.index + mark[0].length, spend);
    reader.skip();
    const before = text.slice(Math.max(0, mark.index - 32), mark.index);
    const id = /[^\d.+\-eE](\d+)[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]*$/.exec(before)?.[1];
    if (!text.startsWith("<<", reader.at) && text[reader.at] !== "[") {
      // Its number cannot be read, but it looks like one: it could be the version of any object.
      if (mark[0] === "obj" && id === undefined && /\d[\0\t\n\f\r ]*$/.test(before)) throw new Uncountable();
      if (id !== undefined) note(Number(id), null);
      continue;
    }
    const value = reader.value();
    if (mark[0] === "trailer") {
      if (value instanceof Map && value.get("/Root") instanceof Map) throw new Uncountable();
      continue;
    }
    if (id === undefined) throw new Uncountable();
    note(Number(id), value);
    if (!(value instanceof Map) || !(value.get("/Type") === "/ObjStm" || (value.has("/N") && value.has("/First")))) continue;
    reader.skip();
    const open = /^stream\r?\n/.exec(text.slice(reader.at, reader.at + 8));
    if (!open) throw new Uncountable();
    objectStream(value, reader.at + open[0].length);
  }

  const under = new Map<number, number>();
  const pagesUnder = (id: number, depth: number): number => {
    const known = under.get(id);
    if (known !== undefined) return known;
    const versions = objects.get(id);
    if (!versions || depth > MAX_DEPTH) throw new Uncountable();
    under.set(id, Infinity); // a tree that comes back to itself has no end
    let most = 0;
    for (const version of versions) {
      spend(TOKEN_COST);
      if (!version || Array.isArray(version)) throw new Uncountable();
      const { kids, count } = version;
      // Some readers go by what the tree says it holds.
      most = Math.max(most, kids === undefined ? 1 : 0, isCount(count) ? count : 0);
      const lists = kids === undefined ? [] : kids instanceof Reference ? objects.get(kids.id) ?? [null] : [kids];
      for (const list of lists) {
        if (!Array.isArray(list)) throw new Uncountable();
        spend((list.length + 1) * TOKEN_COST);
        let sum = 0;
        for (const kid of list) {
          if (!(kid instanceof Reference)) throw new Uncountable();
          sum += pagesUnder(kid.id, depth + 1);
        }
        most = Math.max(most, sum);
      }
    }
    under.set(id, most);
    return most;
  };
  for (const root of roots) typed = Math.max(typed, pagesUnder(root, 0));
  return typed;
}
