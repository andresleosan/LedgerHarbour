/**
 * LH-082: what the app needs to know about a JPEG without decoding it, read from its markers in plain JavaScript, so a
 * photo that is already a JPEG reaches the local reader on a machine without ImageMagick.
 *
 * Only the header is read: the size of the picture, its EXIF orientation, and where the image data starts. Nothing is
 * decoded and no pixel changes.
 */

export interface JpegInfo {
  width: number;
  height: number;
  /** EXIF orientation 1-8; 1 when the photo carries none. */
  orientation: number;
}

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
/** Start-of-frame markers: C0-CF without DHT (C4), JPG (C8) and DAC (CC). */
const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
/** Markers that stand alone, with no length: TEM and RST0-RST7. */
const standsAlone = (marker: number) => marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);

/** A camera writes some dozens of segments before the picture, a big colour profile some hundreds; only a crafted file has more. */
const MAX_SEGMENTS = 10_000;

interface Segment {
  marker: number;
  /** Where the segment starts (its 0xFF) and ends (exclusive), header included. */
  start: number;
  end: number;
}

/** The segments before the image data, and where the image data starts; null when the markers do not hold together. */
function segmentsOf(bytes: Uint8Array): { segments: Segment[]; scanStart: number } | null {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) return null;
  const segments: Segment[] = [];
  let at = 2;
  while (at < bytes.byteLength) {
    if (bytes[at] !== 0xff) return null;
    // Fill bytes (several 0xFF) may come before a marker.
    let markerAt = at + 1;
    while (markerAt < bytes.byteLength && bytes[markerAt] === 0xff) markerAt += 1;
    if (markerAt >= bytes.byteLength) return null;
    const marker = bytes[markerAt];
    if (marker === SOI || marker === EOI || marker === 0x00) return null;
    if (standsAlone(marker)) {
      at = markerAt + 1;
      continue;
    }
    if (markerAt + 2 >= bytes.byteLength) return null;
    const length = (bytes[markerAt + 1] << 8) | bytes[markerAt + 2];
    const end = markerAt + 1 + length;
    if (length < 2 || end > bytes.byteLength) return null;
    if (marker === SOS) return { segments, scanStart: at };
    if (segments.length >= MAX_SEGMENTS) return null;
    segments.push({ marker, start: at, end });
    at = end;
  }
  return null;
}

/** The EXIF orientation in an APP1 segment, or null when it holds none. */
function orientationIn(bytes: Uint8Array, segment: Segment): number | null {
  const body = segment.start + 4;
  // "Exif\0\0", then a TIFF header.
  if (segment.end - body < 14) return null;
  const exif = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
  if (!exif.every((value, index) => bytes[body + index] === value)) return null;
  const tiff = body + 6;
  const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
  const big = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d;
  if (!little && !big) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, little);
  const u32 = (offset: number) => view.getUint32(offset, little);
  if (u16(tiff + 2) !== 42) return null;
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > segment.end) return null;
  const count = u16(ifd);
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > segment.end) return null;
    // Tag 0x0112, type SHORT, one value.
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** The picture's size and orientation from a JPEG's markers; null when it is not a JPEG whose markers hold together. */
export function jpegInfo(bytes: Uint8Array): JpegInfo | null {
  const parsed = segmentsOf(bytes);
  if (!parsed) return null;
  let size: { width: number; height: number } | null = null;
  let orientation: number | null = null;
  for (const segment of parsed.segments) {
    if (isFrame(segment.marker) && size === null) {
      // Length (2), precision (1), height (2), width (2).
      if (segment.end - segment.start < 9) return null;
      const height = (bytes[segment.start + 5] << 8) | bytes[segment.start + 6];
      const width = (bytes[segment.start + 7] << 8) | bytes[segment.start + 8];
      if (width < 1 || height < 1) return null;
      size = { width, height };
    }
    if (segment.marker === 0xe1 && orientation === null) orientation = orientationIn(bytes, segment);
  }
  if (!size) return null;
  // The image data must end with EOI; a few bytes of padding after it are tolerated.
  const tail = bytes.subarray(Math.max(parsed.scanStart, bytes.byteLength - 64));
  let ended = false;
  for (let index = tail.byteLength - 2; index >= 0; index -= 1) {
    if (tail[index] === 0xff && tail[index + 1] === EOI) {
      ended = true;
      break;
    }
  }
  if (!ended) return null;
  return { ...size, orientation: orientation ?? 1 };
}

/**
 * Where the main picture ends: just after the EOI that closes its image data, walked from `scanStart` (stuffed 0xFF00,
 * restart markers, and the tables and scans of a progressive picture are passed over). What a phone writes after it (the
 * secondary pictures of MPF, with their own metadata) is not part of it. Null when the data does not reach an EOI.
 */
function mainPictureEnd(bytes: Uint8Array, scanStart: number): number | null {
  let at = scanStart;
  while (at + 1 < bytes.byteLength) {
    if (bytes[at] !== 0xff) {
      at += 1;
      continue;
    }
    const marker = bytes[at + 1];
    if (marker === EOI) return at + 2;
    // Stuffed byte, fill byte or restart marker: still image data.
    if (marker === 0x00 || marker === 0xff || standsAlone(marker)) {
      at += marker === 0xff ? 1 : 2;
      continue;
    }
    if (marker === SOI) return null;
    // A segment between scans (a table, or the next scan's header): skip it by its length.
    if (at + 3 >= bytes.byteLength) return null;
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

const ICC_PROFILE = [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00];

/**
 * APP0 (JFIF), APP14 (Adobe's colour transform) and the colour profile in APP2 say how to draw the picture: they stay.
 * Any other APP2 block (MPF, which indexes the secondary pictures, or FlashPix) goes.
 */
function keptApp(bytes: Uint8Array, segment: Segment): boolean {
  if (segment.marker === 0xe0 || segment.marker === 0xee) return true;
  if (segment.marker !== 0xe2) return false;
  const body = segment.start + 4;
  return segment.end - body >= ICC_PROFILE.length && ICC_PROFILE.every((value, index) => bytes[body + index] === value);
}

/** A minimal EXIF block with only the orientation tag (big-endian TIFF, one IFD entry). */
function orientationSegment(orientation: number): Uint8Array {
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // MM, 42, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // orientation, SHORT, 1, value
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ];
  const body = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
  const length = body.length + 2;
  return new Uint8Array([0xff, 0xe1, length >> 8, length & 0xff, ...body]);
}

/**
 * The same JPEG without its metadata: the camera, the place (GPS), the comments, the thumbnails and whatever follows the
 * main picture (MPF's secondary pictures and their metadata) go; the main picture's bytes are copied unchanged. Only the
 * orientation is kept, in a minimal EXIF block of its own, so that the reader can still turn the photo upright. Null when
 * the markers do not hold together.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array | null {
  const parsed = segmentsOf(bytes);
  const info = jpegInfo(bytes);
  if (!parsed || !info) return null;
  const end = mainPictureEnd(bytes, parsed.scanStart);
  if (end === null) return null;
  const kept: Uint8Array[] = [new Uint8Array([0xff, SOI])];
  let orientationWritten = false;
  const writeOrientation = () => {
    if (orientationWritten || info.orientation === 1) return;
    kept.push(orientationSegment(info.orientation));
    orientationWritten = true;
  };
  for (const segment of parsed.segments) {
    const isApp = segment.marker >= 0xe0 && segment.marker <= 0xef;
    // Comments (COM) and every other application block (EXIF, XMP, IPTC, MPF, maker notes…) are dropped.
    if (segment.marker === 0xfe || (isApp && !keptApp(bytes, segment))) continue;
    // EXIF goes after JFIF, as the format expects.
    if (segment.marker !== 0xe0) writeOrientation();
    kept.push(bytes.subarray(segment.start, segment.end));
  }
  writeOrientation();
  kept.push(bytes.subarray(parsed.scanStart, end));
  const total = kept.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of kept) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}
