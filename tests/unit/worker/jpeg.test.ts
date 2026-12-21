import { describe, expect, it } from "vitest";

import { jpegInfo, stripJpegMetadata } from "../../../src/modules/worker/jpeg";
import { inventedJpeg, inventedMpfJpeg } from "./jpeg-fixture";

// LH-082: a JPEG's size and orientation read from its markers, and its metadata dropped without touching the picture.
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

describe("jpegInfo", () => {
  it("reads the size and the EXIF orientation from the header", () => {
    expect(jpegInfo(inventedJpeg({ width: 1600, height: 1200, orientation: 6 }))).toEqual({ width: 1600, height: 1200, orientation: 6 });
    expect(jpegInfo(inventedJpeg({ width: 800, height: 3000 }))).toEqual({ width: 800, height: 3000, orientation: 1 });
  });

  it("refuses what is not a JPEG whose markers hold together", () => {
    const good = inventedJpeg({ width: 10, height: 10 });
    expect(jpegInfo(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(jpegInfo(good.subarray(0, 40))).toBeNull();
    // Without its end marker.
    expect(jpegInfo(good.subarray(0, good.byteLength - 2))).toBeNull();
    // A segment length that runs past the file.
    const broken = good.slice();
    broken[4] = 0x7f;
    expect(jpegInfo(broken)).toBeNull();
  });
});

describe("stripJpegMetadata", () => {
  it("drops EXIF (place and camera), comments and the rest, keeps the picture bytes and only the orientation", () => {
    const original = inventedJpeg({ width: 2000, height: 1500, orientation: 6, comment: "INVENTED-COMMENT" });
    const stripped = stripJpegMetadata(original)!;
    expect(text(original)).toContain("GPS-INVENTED-POS");
    expect(text(stripped)).not.toContain("GPS-INVENTED-POS");
    expect(text(stripped)).not.toContain("INVENTED-COMMENT");
    expect(jpegInfo(stripped)).toEqual({ width: 2000, height: 1500, orientation: 6 });
    // From the start of the image data to the end, byte for byte the same.
    const scan = (bytes: Uint8Array) => text(bytes).slice(text(bytes).indexOf("\xff\xda"));
    expect(scan(stripped)).toBe(scan(original));
    expect(text(stripped).startsWith("\xff\xd8\xff\xe0")).toBe(true);
  });

  it("writes no EXIF at all for an upright photo", () => {
    const stripped = stripJpegMetadata(inventedJpeg({ width: 100, height: 100, orientation: 1 }))!;
    expect(text(stripped)).not.toContain("Exif");
    expect(jpegInfo(stripped)?.orientation).toBe(1);
  });

  it("ends at the main picture's end and drops the MPF index and the secondary picture after it (review B5)", () => {
    const original = inventedMpfJpeg();
    expect(jpegInfo(original)).toEqual({ width: 640, height: 480, orientation: 1 });
    expect(text(original)).toContain("SECONDARY-GPS-INVENTED");
    const stripped = stripJpegMetadata(original)!;
    expect(text(stripped)).not.toContain("SECONDARY-GPS-INVENTED");
    expect(text(stripped)).not.toContain("INVENTED-MPF-INDEX");
    expect(text(stripped)).not.toContain("MPF\0");
    // The colour profile stays: it says how to draw the picture.
    expect(text(stripped)).toContain("ICC_PROFILE");
    // One picture: one start, one end, at the very end.
    expect(text(stripped).split("\xff\xd8").length - 1).toBe(1);
    expect(text(stripped).endsWith("\xff\xd9")).toBe(true);
    const main = inventedJpeg({ width: 640, height: 480 });
    const scan = (bytes: Uint8Array) => text(bytes).slice(text(bytes).indexOf("\xff\xda"));
    expect(scan(stripped)).toBe(scan(main));
  });

  it("finds the main picture's end past stuffed bytes, restart markers and the scans of a progressive picture", () => {
    const base = inventedJpeg({ width: 10, height: 10 });
    const sosAt = text(base).indexOf("\xff\xda");
    const head = Array.from(base.subarray(0, sosAt));
    const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00];
    const dht = [0xff, 0xc4, 0x00, 0x05, 0x10, 0x00, 0x00];
    // Stuffed 0xFF00, a restart marker, a second scan after its own table, then the end and junk after it.
    const body = [...sos, 0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33, ...dht, ...sos, 0x44, 0xff, 0x00, 0x55, 0xff, 0xd9];
    const original = new Uint8Array([...head, ...body, ...Array.from("TRAILING-INVENTED", (c) => c.charCodeAt(0))]);
    const stripped = stripJpegMetadata(original)!;
    expect(text(stripped).endsWith(text(new Uint8Array(body)))).toBe(true);
    expect(text(stripped)).not.toContain("TRAILING-INVENTED");
  });

  it("gives nothing for a file that is not a JPEG", () => {
    expect(stripJpegMetadata(new TextEncoder().encode("%PDF-1.4"))).toBeNull();
  });
});
