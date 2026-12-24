// Pretend phone photos of an invented paper: the same page as a good photo and as the bad ones people take. Everything
// is drawn from a fixed random stream, so the same paper always gives the same file.
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export const PHOTO_EFFECTS = [
  /** Flat, sharp and well lit, on a desk. */
  "clean",
  /** Out of focus, low contrast, tilted and heavily compressed. */
  "blurred",
  /** Lying on its side, with nothing in the file that says so. */
  "turned",
  /** Upside down, with nothing in the file that says so. */
  "upside",
  /** Small and lying on its side; the EXIF tag says how to turn it. */
  "exif",
  /** Taken with little light: dark, warm and noisy. */
  "dark",
  /** Creased paper: rows bend and folds throw thin shadows. */
  "wrinkled",
  /** A hand's shadow over half of the page. */
  "shadow",
] as const;
export type PhotoEffect = (typeof PHOTO_EFFECTS)[number];

/** Longest side of the pretend photo: what the app's converter leaves of a phone's. */
const PHOTO_SIDE = 2400;
/** A photo small enough to reach the model as it came, without being drawn again. */
const SMALL_SIDE = 1300;

/** One page drawn at any size (the reader's own rendering is fixed at the size its model takes). */
export async function drawPage(pdf: Uint8Array, longSide: number, number = 1): Promise<Canvas> {
  const task = getDocument({ data: new Uint8Array(pdf), verbosity: 0, useSystemFonts: true, isEvalSupported: false } as Parameters<typeof getDocument>[0]);
  try {
    const page = await (await task.promise).getPage(number);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: longSide / Math.max(size.width, size.height) });
    const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
    await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
    return canvas;
  } finally {
    await task.destroy();
  }
}

function noise(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/** The paper on a desk, filling most of the picture. */
function onDesk(paper: Canvas, tilt = 0): Canvas {
  const margin = Math.round(Math.max(paper.width, paper.height) * 0.035);
  const canvas = createCanvas(paper.width + margin * 2, paper.height + margin * 2);
  const x = canvas.getContext("2d");
  x.fillStyle = "#6f5a45";
  x.fillRect(0, 0, canvas.width, canvas.height);
  x.translate(canvas.width / 2, canvas.height / 2);
  x.rotate((tilt * Math.PI) / 180);
  x.drawImage(paper, -paper.width / 2, -paper.height / 2);
  return canvas;
}
function turned(image: Canvas, quarters: 1 | 2 | 3): Canvas {
  const side = quarters !== 2;
  const canvas = createCanvas(side ? image.height : image.width, side ? image.width : image.height);
  const x = canvas.getContext("2d");
  x.translate(canvas.width / 2, canvas.height / 2);
  x.rotate((quarters * Math.PI) / 2);
  x.drawImage(image, -image.width / 2, -image.height / 2);
  return canvas;
}
/** Bends rows and columns by a few pixels and shades the folds. */
function creased(image: Canvas): Canvas {
  const { width, height } = image;
  const k = Math.max(width, height) / PHOTO_SIDE;
  const rows = createCanvas(width, height);
  const r = rows.getContext("2d");
  for (let y = 0; y < height; y += 2) {
    const shift = k * (9 * Math.sin(y / (140 * k)) + 5 * Math.sin(y / (47 * k)));
    r.drawImage(image, 0, y, width, 2, shift, y, width, 2);
  }
  const out = createCanvas(width, height);
  const x = out.getContext("2d");
  for (let at = 0; at < width; at += 2) {
    const shift = k * (10 * Math.sin(at / (170 * k)) + 4 * Math.sin(at / (61 * k)));
    x.drawImage(rows, at, 0, 2, height, at, shift, 2, height);
  }
  const fold = (x0: number, y0: number, x1: number, y1: number, size: number) => {
    const across = x.createLinearGradient(x0, y0, x0 + (y1 - y0 ? size : 0), y0 + (x1 - x0 ? size : 0));
    across.addColorStop(0, "rgba(0,0,0,0)");
    across.addColorStop(0.45, "rgba(0,0,0,0.38)");
    across.addColorStop(0.55, "rgba(255,255,255,0.35)");
    across.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = across;
    if (x1 - x0) x.fillRect(0, y0, width, size);
    else x.fillRect(x0, 0, size, height);
  };
  const size = 70 * k;
  for (const at of [0.22, 0.41, 0.63, 0.81]) fold(0, height * at, width, height * at, size);
  for (const at of [0.33, 0.68]) fold(width * at, 0, width * at, height, size);
  return out;
}
/** Every pixel times `light` (by colour), with grain. */
function relit(image: Canvas, light: [number, number, number], grain: number): Canvas {
  const x = image.getContext("2d");
  const data = x.getImageData(0, 0, image.width, image.height);
  const next = noise(20260820);
  for (let i = 0; i < data.data.length; i += 4) {
    const g = (next() - 0.5) * grain;
    for (let c = 0; c < 3; c++) data.data[i + c] = Math.max(0, Math.min(255, data.data[i + c] * light[c] + g));
  }
  x.putImageData(data, 0, 0);
  return image;
}
function shaded(image: Canvas): Canvas {
  const x = image.getContext("2d");
  const dark = x.createLinearGradient(image.width * 0.42, 0, image.width * 0.6, image.height * 0.04);
  dark.addColorStop(0, "rgba(10,12,25,0)");
  dark.addColorStop(1, "rgba(10,12,25,0.62)");
  x.fillStyle = dark;
  x.fillRect(0, 0, image.width, image.height);
  return image;
}
/** The orientation tag of a phone that was held on its side (6: turn it a quarter clockwise to see it). */
function withOrientation(jpeg: Buffer, orientation: number): Buffer {
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), Buffer.from(tiff)]);
  const length = body.length + 2;
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, length >> 8, length & 255]), body, jpeg.subarray(2)]);
}

/** A JPEG photo of the first page of an invented PDF. */
export async function photoOf(pdf: Uint8Array, effect: PhotoEffect): Promise<Buffer> {
  const paper = await drawPage(pdf, Math.round((effect === "exif" ? SMALL_SIDE : PHOTO_SIDE) / 1.07));
  switch (effect) {
    case "clean":
      return onDesk(paper, 0.4).toBuffer("image/jpeg", 88);
    case "blurred": {
      const flat = onDesk(paper, 2.2);
      const canvas = createCanvas(flat.width, flat.height);
      const x = canvas.getContext("2d");
      x.filter = "blur(3px) contrast(60%) brightness(104%)";
      x.drawImage(flat, 0, 0);
      return canvas.toBuffer("image/jpeg", 30);
    }
    case "turned":
      return turned(onDesk(paper, 0.4), 3).toBuffer("image/jpeg", 88);
    case "upside":
      return turned(onDesk(paper, 0.4), 2).toBuffer("image/jpeg", 88);
    case "exif":
      return withOrientation(turned(onDesk(paper, 0.4), 3).toBuffer("image/jpeg", 90), 6);
    case "dark":
      return relit(onDesk(paper, -0.8), [0.3, 0.26, 0.19], 26).toBuffer("image/jpeg", 70);
    case "wrinkled":
      return onDesk(creased(paper), 1).toBuffer("image/jpeg", 80);
    case "shadow":
      return shaded(onDesk(paper, -0.6)).toBuffer("image/jpeg", 82);
  }
}
