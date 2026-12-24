import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";

export const MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;
export const MAX_UPLOAD_REQUEST_BODY_BYTES = MAX_UPLOAD_SIZE_BYTES + 64 * 1024;
export const MAX_FILE_NAME_LENGTH = 255;

export const UPLOAD_ERROR_CODES = {
  INVALID_METADATA: "INVALID_UPLOAD_METADATA",
  EMPTY_FILE: "EMPTY_DOCUMENT",
  FILE_TOO_LARGE: "DOCUMENT_TOO_LARGE",
  SIZE_MISMATCH: "DOCUMENT_SIZE_MISMATCH",
  UNSUPPORTED_FORMAT: "UNSUPPORTED_DOCUMENT_FORMAT",
  MIME_EXTENSION_MISMATCH: "DOCUMENT_MIME_EXTENSION_MISMATCH",
  SIGNATURE_MISMATCH: "DOCUMENT_SIGNATURE_MISMATCH",
} as const;

export type UploadErrorCode = (typeof UPLOAD_ERROR_CODES)[keyof typeof UPLOAD_ERROR_CODES];

const publicMessages: Record<UploadErrorCode, string> = {
  INVALID_UPLOAD_METADATA: "The upload metadata is invalid.",
  EMPTY_DOCUMENT: "The document is empty.",
  DOCUMENT_TOO_LARGE: "The document exceeds the 10 MiB limit.",
  DOCUMENT_SIZE_MISMATCH: "The declared document size is invalid.",
  UNSUPPORTED_DOCUMENT_FORMAT: "The document format is not supported.",
  DOCUMENT_MIME_EXTENSION_MISMATCH: "The document metadata does not match its content.",
  DOCUMENT_SIGNATURE_MISMATCH: "The document content is corrupt or does not match its format.",
};

const MIME_TYPES = { pdf: "application/pdf", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", tiff: "image/tiff" } as const;
type UploadFormat = keyof typeof MIME_TYPES;
/** The usual names, to say of a broken file that it is broken and not that it is of another kind. */
const FORMAT_NAMES: readonly string[] = [".pdf", ".jpg", ".jpeg", ".png", ".heic", ".tif", ".tiff"];

export class UploadValidationError extends Error {
  readonly name = "UploadValidationError";

  constructor(readonly code: UploadErrorCode) {
    super(publicMessages[code]);
  }
}

export interface UploadMetadata {
  name: string;
  mimeType: string;
  sizeBytes: number;
  data: Uint8Array;
}

export interface ValidatedUpload {
  originalFileName: string;
  originalMimeType: string;
  originalSizeBytes: number;
  checksum: string;
  format: UploadFormat;
  data: Uint8Array;
}

function fail(code: UploadErrorCode): never {
  throw new UploadValidationError(code);
}

function matchesPrefix(data: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((value, index) => data[index] === value);
}

function readU16(data: Uint8Array, offset: number, littleEndian: boolean): number {
  return littleEndian ? data[offset] | (data[offset + 1] << 8) : (data[offset] << 8) | data[offset + 1];
}

function readU32(data: Uint8Array, offset: number, littleEndian: boolean): number {
  if (littleEndian) return (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0;
  return ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0;
}

/** More pieces than any program writes (a PNG of 10 MB has some thousands, a HEIC some tens): only a crafted file has them. */
const MAX_PNG_CHUNKS = 100_000;
const MAX_HEIC_BOXES = 1_000;
/** The kinds a HEIC says it is compatible with: some ten. */
const MAX_HEIC_BRANDS = 64;

/** Where a PDF may begin and end: some programs write a few lines before the header and after the last mark, and readers allow it. */
const PDF_HEADER_WITHIN = 1024;
const PDF_END_WITHIN = 2048;

function hasPdfStructure(data: Uint8Array): boolean {
  const text = (from: number, to: number) => Buffer.from(data.subarray(from, to)).toString("latin1");
  return data.length >= 12 && /%PDF-[12]\.\d/.test(text(0, PDF_HEADER_WITHIN)) && text(Math.max(0, data.length - PDF_END_WITHIN), data.length).includes("%%EOF");
}

function hasJpegStructure(data: Uint8Array): boolean {
  if (data.length < 8 || !matchesPrefix(data, [0xff, 0xd8])) return false;
  let offset = 2;
  let hasFrame = false;
  let hasScan = false;
  while (offset < data.length) {
    if (data[offset++] !== 0xff) return false;
    while (data[offset] === 0xff) offset += 1;
    if (offset >= data.length) return false;
    const marker = data[offset++];
    if (marker === 0xda) {
      hasScan = true;
      if (offset + 2 > data.length) return false;
      const scanLength = (data[offset] << 8) | data[offset + 1];
      if (scanLength < 2 || offset + scanLength > data.length) return false;
      offset += scanLength;
      let nextSegment = false;
      while (offset < data.length) {
        const scanByte = data[offset++];
        if (scanByte !== 0xff) continue;
        if (offset >= data.length) return false;
        const scanMarkerStart = offset - 1;
        let scanMarker = data[offset++];
        while (scanMarker === 0xff) {
          if (offset >= data.length) return false;
          scanMarker = data[offset++];
        }
        if (scanMarker === 0x00 || (scanMarker >= 0xd0 && scanMarker <= 0xd7)) continue;
        // What follows the picture is not looked at: phones add a second picture or a moment of video there.
        if (scanMarker === 0xd9) return hasFrame && hasScan;
        offset = scanMarkerStart;
        nextSegment = true;
        break;
      }
      if (!nextSegment) return false;
      continue;
    }
    if (marker === 0xd9) return false;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) hasFrame = true;
    if (offset + 2 > data.length) return false;
    const segmentLength = (data[offset] << 8) | data[offset + 1];
    if (segmentLength < 2 || offset + segmentLength > data.length) return false;
    offset += segmentLength;
  }
  return false;
}

function hasPngStructure(data: Uint8Array): boolean {
  if (!matchesPrefix(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return false;
  let offset = 8;
  let hasHeader = false;
  let hasData = false;
  for (let chunks = 0; offset + 12 <= data.length && chunks < MAX_PNG_CHUNKS; chunks += 1) {
    const length = readU32(data, offset, false);
    const typeStart = offset + 4;
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > data.length) return false;
    const type = String.fromCharCode(...data.slice(typeStart, typeStart + 4));
    const chunkData = data.subarray(typeStart + 4, typeStart + 4 + length);
    const expectedCrc = readU32(data, typeStart + 4 + length, false);
    if (crc32(data.subarray(typeStart, typeStart + 4 + length)) !== expectedCrc) return false;
    if (type === "IHDR") {
      if (hasHeader || length !== 13 || readU32(chunkData, 0, false) === 0 || readU32(chunkData, 4, false) === 0) return false;
      hasHeader = true;
    }
    if (type === "IDAT") hasData = true;
    if (type === "IEND") return hasHeader && hasData && length === 0 && chunkEnd === data.length;
    offset = chunkEnd;
  }
  return false;
}

function hasTiffStructure(data: Uint8Array): boolean {
  const littleEndian = matchesPrefix(data, [0x49, 0x49]);
  if ((!littleEndian && !matchesPrefix(data, [0x4d, 0x4d])) || data.length < 14 || readU16(data, 2, littleEndian) !== 42) return false;
  const ifdOffset = readU32(data, 4, littleEndian);
  if (ifdOffset + 2 > data.length) return false;
  const entryCount = readU16(data, ifdOffset, littleEndian);
  const entriesEnd = ifdOffset + 2 + entryCount * 12;
  if (entriesEnd + 4 > data.length) return false;
  let hasWidth = false;
  let hasHeight = false;
  for (let offset = ifdOffset + 2; offset < entriesEnd; offset += 12) {
    const tag = readU16(data, offset, littleEndian);
    const type = readU16(data, offset + 2, littleEndian);
    const count = readU32(data, offset + 4, littleEndian);
    if (count !== 1 || (type !== 3 && type !== 4)) continue;
    const value = type === 3 ? readU16(data, offset + 8, littleEndian) : readU32(data, offset + 8, littleEndian);
    if (tag === 256 && value > 0) hasWidth = true;
    if (tag === 257 && value > 0) hasHeight = true;
  }
  return hasWidth && hasHeight;
}

function hasHeicStructure(data: Uint8Array): boolean {
  const brands = ["heic", "heix", "hevc", "hevx", "mif1", "msf1"];
  let offset = 0;
  let hasFileType = false;
  let hasMeta = false;
  let hasMediaData = false;
  for (let boxes = 0; offset + 8 <= data.length && boxes < MAX_HEIC_BOXES; boxes += 1) {
    const size = readU32(data, offset, false);
    const type = String.fromCharCode(...data.slice(offset + 4, offset + 8));
    const end = size === 0 ? data.length : offset + size;
    if (size !== 0 && (size < 8 || end > data.length)) return false;
    if (offset === 0) {
      if (type !== "ftyp" || end - offset < 16) return false;
      const majorBrand = String.fromCharCode(...data.slice(offset + 8, offset + 12));
      let hasCompatibleBrand = false;
      const brandsEnd = Math.min(end, offset + 16 + MAX_HEIC_BRANDS * 4);
      for (let brandOffset = offset + 16; brandOffset + 4 <= brandsEnd; brandOffset += 4) {
        if (brands.includes(String.fromCharCode(...data.slice(brandOffset, brandOffset + 4)))) hasCompatibleBrand = true;
      }
      hasFileType = brands.includes(majorBrand) || hasCompatibleBrand;
      if (!hasFileType) return false;
    }
    if (type === "meta") hasMeta = true;
    if (type === "mdat") hasMediaData = true;
    offset = end;
    if (size === 0) break;
  }
  return offset === data.length && hasFileType && hasMeta && hasMediaData;
}

function hasSignature(format: UploadFormat, data: Uint8Array): boolean {
  if (format === "pdf") return hasPdfStructure(data);
  if (format === "jpeg") return hasJpegStructure(data);
  if (format === "png") return hasPngStructure(data);
  if (format === "tiff") return hasTiffStructure(data);
  return hasHeicStructure(data);
}

/** The format the content itself shows. What a browser or a file name says is often wrong: a .jfif, a HEIC with no type, a photo renamed. */
function formatOf(data: Uint8Array): UploadFormat | null {
  if (matchesPrefix(data, [0xff, 0xd8, 0xff])) return hasSignature("jpeg", data) ? "jpeg" : null;
  return (["pdf", "png", "tiff", "heic"] as const).find((format) => hasSignature(format, data)) ?? null;
}

/** Whether a TIFF says it holds more than one page. */
export function hasSeveralPages(upload: Pick<ValidatedUpload, "format" | "data">): boolean {
  if (upload.format !== "tiff") return false;
  const { data } = upload;
  const littleEndian = matchesPrefix(data, [0x49, 0x49]);
  const first = readU32(data, 4, littleEndian);
  return readU32(data, first + 2 + readU16(data, first, littleEndian) * 12, littleEndian) !== 0;
}

export function validateUpload(input: UploadMetadata): ValidatedUpload {
  if (!input || typeof input.name !== "string" || typeof input.mimeType !== "string" ||
    !Number.isInteger(input.sizeBytes) || !(input.data instanceof Uint8Array)) {
    return fail(UPLOAD_ERROR_CODES.INVALID_METADATA);
  }
  if ([...input.name].length > MAX_FILE_NAME_LENGTH) fail(UPLOAD_ERROR_CODES.INVALID_METADATA);
  if (input.data.byteLength === 0) fail(UPLOAD_ERROR_CODES.EMPTY_FILE);
  if (input.sizeBytes !== input.data.byteLength) fail(UPLOAD_ERROR_CODES.SIZE_MISMATCH);
  if (input.sizeBytes > MAX_UPLOAD_SIZE_BYTES) fail(UPLOAD_ERROR_CODES.FILE_TOO_LARGE);

  const dot = input.name.lastIndexOf(".");
  const extension = dot >= 0 ? input.name.slice(dot).toLowerCase() : "";
  const format = formatOf(input.data);
  if (!format) return fail(FORMAT_NAMES.includes(extension) ? UPLOAD_ERROR_CODES.SIGNATURE_MISMATCH : UPLOAD_ERROR_CODES.UNSUPPORTED_FORMAT);

  return {
    originalFileName: input.name,
    originalMimeType: MIME_TYPES[format],
    originalSizeBytes: input.sizeBytes,
    checksum: createHash("sha256").update(input.data).digest("hex"),
    format,
    data: input.data,
  };
}
