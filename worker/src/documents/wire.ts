// The messages between the reader and the process that opens documents: a JSON head and raw bytes, each with its
// length first. No imports from the reader: both sides load this file.
import { MAX_MESSAGE_BYTES } from "./limits.ts";

/** Argument that turns this program into the process that opens documents. */
export const CHILD_ARGUMENT = "--abrir-documentos";

export type Request =
  | { op: "open"; pages: number }
  | { op: "draw"; page: number; longSide: number }
  | { op: "fit"; longSide: number }
  | { op: "halves"; cutInto: "rows" | "sides" }
  | { op: "sharpness" };
/** `value`: rows of each page, or a number. `parts`: lengths of the pictures joined in the bytes; none when it could not be decoded. */
export type Reply = { ready: true } | { ok: true; value?: unknown; parts?: number[] } | { ok: false };

export function encode(head: Request | Reply, body: Uint8Array = new Uint8Array()): Buffer[] {
  const json = Buffer.from(JSON.stringify(head));
  const sizes = Buffer.alloc(8);
  sizes.writeUInt32BE(json.length, 0);
  sizes.writeUInt32BE(body.length, 4);
  return [sizes, json, Buffer.from(body.buffer, body.byteOffset, body.byteLength)];
}

/** Gives each whole message as it arrives. Throws at the first one that is too large or is not JSON. */
export function decoder(onMessage: (head: unknown, body: Buffer) => void) {
  let chunks: Buffer[] = [];
  let have = 0;
  let need = 8;
  let sizes: [number, number] | null = null;
  return (chunk: Buffer) => {
    chunks.push(chunk);
    have += chunk.length;
    while (have >= need) {
      const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, have);
      const taken = all.subarray(0, need);
      chunks = [all.subarray(need)];
      have -= need;
      if (!sizes) {
        sizes = [taken.readUInt32BE(0), taken.readUInt32BE(4)];
        if (sizes[0] > MAX_MESSAGE_BYTES || sizes[1] > MAX_MESSAGE_BYTES) throw new Error("message too large");
        need = sizes[0] + sizes[1];
      } else {
        const [json] = sizes;
        sizes = null;
        need = 8;
        onMessage(JSON.parse(taken.toString("utf8", 0, json)), taken.subarray(json));
      }
    }
  };
}
