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
