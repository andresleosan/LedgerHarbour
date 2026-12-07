import { crc32, deflateRawSync } from "node:zlib";

export interface ZipEntry {
  /** A relative path with forward slashes. */
  name: string;
  data: Uint8Array;
}

const textEncoder = new TextEncoder();

/** Seconds since 1980 are not kept: every entry carries the same fixed date, so the same files give the same archive. */
const DOS_TIME = 0;
const DOS_DATE = (1980 - 1980) << 9 | (1 << 5) | 1;

function safeName(name: string): string {
  return name.replace(/\\/g, "/").split("/").filter((part) => part !== "" && part !== "." && part !== "..").join("/");
}

/** A ZIP archive (deflate, no ZIP64) of the entries, in order. The standard library writes it; there is no dependency. */
export function zipFiles(entries: readonly ZipEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const seen = new Set<string>();
  for (const entry of entries) {
    const name = safeName(entry.name);
    if (!name || seen.has(name)) throw new RangeError("Archive entries need distinct, non-empty names.");
    seen.add(name);
    const nameBytes = textEncoder.encode(name);
    const compressed = deflateRawSync(entry.data);
    const checksum = crc32(entry.data) >>> 0;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 8, true);
    local.setUint16(10, DOS_TIME, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, checksum, true);
    local.setUint32(18, compressed.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, compressed);

    const directory = new DataView(new ArrayBuffer(46));
    directory.setUint32(0, 0x02014b50, true);
    directory.setUint16(4, 20, true);
    directory.setUint16(6, 20, true);
    directory.setUint16(8, 0x0800, true);
    directory.setUint16(10, 8, true);
    directory.setUint16(12, DOS_TIME, true);
    directory.setUint16(14, DOS_DATE, true);
    directory.setUint32(16, checksum, true);
    directory.setUint32(20, compressed.length, true);
    directory.setUint32(24, entry.data.length, true);
    directory.setUint16(28, nameBytes.length, true);
    directory.setUint32(42, offset, true);
    central.push(new Uint8Array(directory.buffer), nameBytes);

    offset += 30 + nameBytes.length + compressed.length;
  }
  const directorySize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);

  const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/** The entries of an archive written by `zipFiles`, for tests: names and inflated contents. */
export async function readZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const { inflateRawSync } = await import("node:zlib");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map<string, Uint8Array>();
  let at = 0;
  while (at + 30 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    const compressedSize = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const start = at + 30 + nameLength + extraLength;
    files.set(name, new Uint8Array(inflateRawSync(bytes.subarray(start, start + compressedSize))));
    at = start + compressedSize;
  }
  return files;
}
