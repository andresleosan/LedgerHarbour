const decoder = new TextDecoder("windows-1252");

function fromHex(hex: string): string {
  const clean = hex.length % 2 ? `${hex}0` : hex;
  const bytes = new Uint8Array(clean.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16);
  return decoder.decode(bytes);
}

/** What an escape or windows-1252 draws as another character. */
const NEEDS_DECODING = /[\\\x80-\x9f]/;

function fromLiteral(literal: string): string {
  if (!NEEDS_DECODING.test(literal)) return literal;
  const bytes: number[] = [];
  for (let index = 0; index < literal.length; index += 1) {
    const char = literal[index];
    if (char !== "\\") {
      bytes.push(literal.charCodeAt(index) & 0xff);
      continue;
    }
    const next = literal[++index];
    if (next >= "0" && next <= "7") {
      let octal = next;
      while (octal.length < 3 && literal[index + 1] >= "0" && literal[index + 1] <= "7") octal += literal[++index];
      bytes.push(Number.parseInt(octal, 8) & 0xff);
    } else {
      const escapes: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 };
      bytes.push(escapes[next] ?? next.charCodeAt(0));
    }
  }
  return decoder.decode(new Uint8Array(bytes));
}

/** The text of one operand of TJ (an array of hex and literal strings) as it is drawn. */
function fromArray(items: string, until: number): string {
  let text = "";
  for (const piece of items.matchAll(/<([0-9a-fA-F\s]*)>|\(((?:[^()\\]|\\.)*)\)/g)) {
    text += piece[1] !== undefined ? fromHex(piece[1].replace(/\s/g, "")) : fromLiteral(piece[2]);
    if (performance.now() > until) break;
  }
  return text;
}

/** Where the operand opened just before `from` closes: at `close`, or at another `reopen`; -1 when neither comes. */
function closingAt(block: string, from: number, close: string, reopen?: string): number {
  for (let at = from; at < block.length; at += 1) {
    if (block[at] === "\\") at += 1;
    else if (block[at] === close || block[at] === reopen) return at;
  }
  return -1;
}

const SHOWS = { "[": /\s*TJ/y, "(": /\s*Tj/y };

/** The text-showing operations of one BT…ET block, in one pass: it never looks twice at the same stretch. */
function shownIn(block: string, until: number): string[] {
  const lines: string[] = [];
  let arraysOver = false;
  for (let at = 0; at < block.length; at += 1) {
    const open = block[at];
    if ((open !== "[" || arraysOver) && open !== "(") continue;
    const end = open === "[" ? closingAt(block, at + 1, "]") : closingAt(block, at + 1, ")", "(");
    // Nothing closes it, so nothing closes a later one of its kind either.
    if (end === -1) {
      if (open === "(") break;
      arraysOver = true;
      continue;
    }
    if (open === "(" && block[end] === "(") {
      at = end - 1;
      continue;
    }
    const shows = SHOWS[open];
    shows.lastIndex = end + 1;
    if (shows.test(block)) lines.push(open === "[" ? fromArray(block.slice(at + 1, end), until) : fromLiteral(block.slice(at + 1, end)));
    at = end;
    if (performance.now() > until) break;
  }
  return lines;
}

/**
 * The text of a PDF made by `renderPdf`, one line per text-showing operation, in drawing order.
 * It reads uncompressed content streams only. Besides the tests, which check what a document says, the upload uses it on
 * files anybody sends, so its time grows with the size of the file and no faster, and `until` (of `performance.now()`)
 * stops it with what it has found.
 */
export function extractPdfText(pdf: Uint8Array, until = Number.POSITIVE_INFINITY): string {
  const source = Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength).toString("latin1");
  const lines: string[] = [];
  const begin = /BT\r?\n/g;
  for (let found = begin.exec(source); found && performance.now() <= until; found = begin.exec(source)) {
    const end = source.indexOf("\nET", begin.lastIndex);
    if (end === -1) break;
    for (const line of shownIn(source.slice(begin.lastIndex, end), until)) lines.push(line);
    begin.lastIndex = end + 3;
  }
  return lines.join("\n");
}
