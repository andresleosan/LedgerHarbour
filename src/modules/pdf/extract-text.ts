const decoder = new TextDecoder("windows-1252");

function fromHex(hex: string): string {
  const clean = hex.length % 2 ? `${hex}0` : hex;
  const bytes = new Uint8Array(clean.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16);
  return decoder.decode(bytes);
}

function fromLiteral(literal: string): string {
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

/**
 * The text of a PDF made by `renderPdf`, one line per text-showing operation, in drawing order.
 * It reads uncompressed content streams only; it exists so tests can check what a document says.
 */
export function extractPdfText(pdf: Uint8Array): string {
  const source = Buffer.from(pdf).toString("latin1");
  const lines: string[] = [];
  for (const block of source.matchAll(/BT\r?\n([\s\S]*?)\r?\nET/g)) {
    for (const op of block[1].matchAll(/\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^()\\]|\\.)*)\)\s*Tj/g)) {
      let text = "";
      if (op[1] !== undefined) {
        for (const piece of op[1].matchAll(/<([0-9a-fA-F\s]*)>|\(((?:[^()\\]|\\.)*)\)/g)) {
          text += piece[1] !== undefined ? fromHex(piece[1].replace(/\s/g, "")) : fromLiteral(piece[2]);
        }
      } else {
        text = fromLiteral(op[2]);
      }
      lines.push(text);
    }
  }
  return lines.join("\n");
}
