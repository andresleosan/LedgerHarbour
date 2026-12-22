import { createCanvas, loadImage } from "@napi-rs/canvas";

/**
 * Longest side, in pixels, of every image the model sees (photos and rendered
 * PDF pages). The engine turns an image into tokens by its area and spends
 * most of a page's time reading them: about 2100 tokens and 45-70 s at 2000 px
 * against about 850 tokens and 25-40 s at 1000 px, with the same readings on
 * the invented documents (measured, see docs/medicion-lectura.md).
 */
export const IMAGE_LONG_SIDE = 1400;

/**
 * A photo larger than IMAGE_LONG_SIDE is scaled down to it (JPEG, quality 90).
 * A smaller one, or one that cannot be decoded here, is sent unchanged.
 */
export async function fitImage(
  bytes: Uint8Array,
  longSide = IMAGE_LONG_SIDE,
): Promise<Uint8Array> {
  let image: Awaited<ReturnType<typeof loadImage>>;
  try {
    image = await loadImage(Buffer.from(bytes));
  } catch {
    return bytes;
  }
  const side = Math.max(image.width, image.height);
  if (!side || side <= longSide) return bytes;
  const k = longSide / side;
  const canvas = createCanvas(
    Math.max(1, Math.round(image.width * k)),
    Math.max(1, Math.round(image.height * k)),
  );
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Uint8Array(canvas.toBuffer("image/jpeg", 90));
}

/**
 * An image in two, overlapping by a tenth so nothing is lost at the cut: its
 * top and bottom, or its left and right sides. Null when it cannot be decoded here.
 */
export async function imageHalves(bytes: Uint8Array, cutInto: "rows" | "sides"): Promise<[Uint8Array, Uint8Array] | null> {
  let image: Awaited<ReturnType<typeof loadImage>>;
  try {
    image = await loadImage(Buffer.from(bytes));
  } catch {
    return null;
  }
  const width = cutInto === "sides" ? Math.ceil(image.width * 0.55) : image.width;
  const height = cutInto === "rows" ? Math.ceil(image.height * 0.55) : image.height;
  if (width < 2 || height < 2) return null;
  const cut = (x: number, y: number) => {
    const canvas = createCanvas(width, height);
    canvas.getContext("2d").drawImage(image, -x, -y);
    return new Uint8Array(canvas.toBuffer("image/jpeg", 92));
  };
  return [cut(0, 0), cut(image.width - width, image.height - height)];
}

/** Longest side in pixels, or null when the image cannot be decoded here. */
export async function longSide(bytes: Uint8Array): Promise<number | null> {
  try {
    const image = await loadImage(Buffer.from(bytes));
    return Math.max(image.width, image.height) || null;
  } catch {
    return null;
  }
}

/** Long side at which sharpness is measured, so photos of any size compare. */
const SHARPNESS_SIDE = 1000;

/**
 * Variance of the Laplacian of the image in grey, at SHARPNESS_SIDE px on its
 * long side: high for crisp print, low for a blurred photo. Measured on the
 * invented photos (docs/medicion-lectura.md): 690-2110 clean against 4-53
 * blurred. Null when the image cannot be decoded here or is almost uniform
 * (lightest and darkest grey within 32 levels), where there is no print to judge.
 */
export async function sharpness(bytes: Uint8Array): Promise<number | null> {
  let image: Awaited<ReturnType<typeof loadImage>>;
  try {
    image = await loadImage(Buffer.from(bytes));
  } catch {
    return null;
  }
  const side = Math.max(image.width, image.height);
  if (!side) return null;
  const k = SHARPNESS_SIDE / side;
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
