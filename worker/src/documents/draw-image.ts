// Decodes and draws pictures. Runs only in the process of its own that documents get (child.ts).
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { declaredSize } from "./header.ts";
import { MAX_PIXELS } from "./limits.ts";

/** Null when it cannot be decoded; throws when it asks for too much. */
async function open(bytes: Uint8Array) {
  const size = declaredSize(bytes);
  if (!size) return null;
  if (size.width * size.height > MAX_PIXELS) throw new Error("asks too much");
  try {
    const image = await loadImage(Buffer.from(bytes));
    return image.width && image.height ? image : null;
  } catch {
    return null;
  }
}

/** The picture drawn again, at most `longSide` px on its long side. */
export async function fit(bytes: Uint8Array, longSide: number): Promise<Buffer | null> {
  const image = await open(bytes);
  if (!image) return null;
  const k = Math.min(1, longSide / Math.max(image.width, image.height));
  const canvas = createCanvas(Math.max(1, Math.round(image.width * k)), Math.max(1, Math.round(image.height * k)));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  // At its own size nothing is averaged out, so it is kept closer to what came.
  return canvas.toBuffer("image/jpeg", k < 1 ? 90 : 95);
}

/** Two halves that overlap by a tenth, so nothing is lost at the cut. */
export async function halves(bytes: Uint8Array, cutInto: "rows" | "sides"): Promise<[Buffer, Buffer] | null> {
  const image = await open(bytes);
  if (!image) return null;
  const width = cutInto === "sides" ? Math.ceil(image.width * 0.55) : image.width;
  const height = cutInto === "rows" ? Math.ceil(image.height * 0.55) : image.height;
  if (width < 2 || height < 2) return null;
  const cut = (x: number, y: number) => {
    const canvas = createCanvas(width, height);
    canvas.getContext("2d").drawImage(image, -x, -y);
    return canvas.toBuffer("image/jpeg", 92);
  };
  return [cut(0, 0), cut(image.width - width, image.height - height)];
}

/** Long side at which sharpness is measured, so photos of any size compare. */
const SHARPNESS_SIDE = 1000;

/** See sharpness() in image.ts. */
export async function sharpnessOf(bytes: Uint8Array): Promise<number | null> {
  const image = await open(bytes);
  if (!image) return null;
  const k = SHARPNESS_SIDE / Math.max(image.width, image.height);
  const width = Math.max(3, Math.round(image.width * k));
  const height = Math.max(3, Math.round(image.height * k));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const grey = new Float64Array(width * height);
  let lightest = 0;
  let darkest = 255;
  for (let i = 0; i < grey.length; i++) {
    grey[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    lightest = Math.max(lightest, grey[i]);
    darkest = Math.min(darkest, grey[i]);
  }
  // An almost uniform image (blank, or a solid colour) has no print to judge.
  if (lightest - darkest < 32) return null;
  let n = 0;
  let sum = 0;
  let squares = 0;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const l = grey[i - 1] + grey[i + 1] + grey[i - width] + grey[i + width] - 4 * grey[i];
      n++;
      sum += l;
      squares += l * l;
    }
  return squares / n - (sum / n) ** 2;
}
