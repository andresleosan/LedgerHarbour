// Pictures, decoded and drawn in the process of their own that documents get (sandbox.ts).
import { UnreadableDocumentError } from "../types.ts";
import { declaredSize } from "./header.ts";
import { currentDocuments, insideJob } from "./sandbox.ts";

/**
 * Longest side, in pixels, of every image the model sees (photos and rendered
 * PDF pages). The engine turns an image into tokens by its area and spends
 * most of a page's time reading them: about 2100 tokens and 45-70 s at 2000 px
 * against about 850 tokens and 25-40 s at 1000 px, with the same readings on
 * the invented documents (measured, see docs/medicion-lectura.md).
 */
export const IMAGE_LONG_SIDE = 1400;

/** Pictures this program drew: the model's engine never decodes a file as it came. */
const drawn = new WeakSet<Uint8Array>();
export function ours(image: Uint8Array) {
  drawn.add(image);
  return image;
}

/**
 * The picture as a JPEG of at most `longSide` px, always drawn again unless this program drew it and it already fits.
 * In a job, one that cannot be decoded is unreadable; elsewhere it is returned as it is.
 */
export async function fitImage(bytes: Uint8Array, longSide = IMAGE_LONG_SIDE): Promise<Uint8Array> {
  const size = declaredSize(bytes);
  if (size && drawn.has(bytes) && Math.max(size.width, size.height) <= longSide) return bytes;
  const image = size && (await currentDocuments().pictures({ op: "fit", longSide }, bytes))[0];
  if (image) return ours(image);
  if (insideJob()) throw new UnreadableDocumentError();
  return bytes;
}

/**
 * An image in two, overlapping by a tenth so nothing is lost at the cut: its
 * top and bottom, or its left and right sides. Null when it cannot be decoded here.
 */
export async function imageHalves(bytes: Uint8Array, cutInto: "rows" | "sides"): Promise<[Uint8Array, Uint8Array] | null> {
  if (!declaredSize(bytes)) return null;
  const [a, b] = await currentDocuments().pictures({ op: "halves", cutInto }, bytes);
  return a && b ? [ours(a), ours(b)] : null;
}

/** Longest side in pixels, or null when its header does not say. */
export async function longSide(bytes: Uint8Array): Promise<number | null> {
  const size = declaredSize(bytes);
  return size && Math.max(size.width, size.height);
}

/**
 * Variance of the Laplacian of the image in grey, at 1000 px on its
 * long side: high for crisp print, low for a blurred photo. Measured on the
 * invented photos (docs/medicion-lectura.md): 690-2110 clean against 4-53
 * blurred. Null when the image cannot be decoded here or is almost uniform
 * (lightest and darkest grey within 32 levels), where there is no print to judge.
 */
export async function sharpness(bytes: Uint8Array): Promise<number | null> {
  return declaredSize(bytes) && currentDocuments().number({ op: "sharpness" }, bytes);
}
