/**
 * LH-082: invented JPEG files made marker by marker, for the tests that read JPEG headers without decoding. The picture
 * data is a few made-up bytes: nothing here is ever drawn.
 */
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];

/** An EXIF block (little-endian) with an orientation and a made-up "GPS" pointer and maker text. */
function exif(orientation: number | null): number[] {
  const entries: number[][] = [];
  if (orientation !== null) entries.push([0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation, 0x00, 0x00, 0x00]);
  // GPSInfo pointer (0x8825, LONG) and the camera make plus a made-up text after the IFD.
  entries.push([0x25, 0x88, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x40, 0x00, 0x00, 0x00]);
  const ifd = [entries.length, 0x00, ...entries.flat(), 0x00, 0x00, 0x00, 0x00];
  const tiff = [0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, ...ifd, ...Array.from("GPS-INVENTED-POS", (c) => c.charCodeAt(0))];
  return [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
}

export function inventedJpeg(options: { width: number; height: number; orientation?: number | null; comment?: string }): Uint8Array {
  const jfif = segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const app1 = segment(0xe1, exif(options.orientation ?? null));
  const comment = options.comment ? segment(0xfe, Array.from(options.comment, (c) => c.charCodeAt(0))) : [];
  const dqt = segment(0xdb, [0x00, ...new Array(64).fill(1)]);
  const sof = segment(0xc0, [0x08, options.height >> 8, options.height & 0xff, options.width >> 8, options.width & 0xff, 0x01, 0x01, 0x11, 0x00]);
  const dht = segment(0xc4, [0x00, 0x01, ...new Array(15).fill(0), 0x00]);
  const sos = segment(0xda, [0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
  const scan = [0x12, 0x34, 0xff, 0x00, 0x56, 0x78];
  return new Uint8Array([0xff, 0xd8, ...jfif, ...app1, ...comment, ...dqt, ...sof, ...dht, ...sos, ...scan, 0xff, 0xd9]);
}
