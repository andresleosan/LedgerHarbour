/** What is done to a file on this device before it travels: its fingerprint, and a big photo made to fit. No React here. */

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const LONG_SIDE = 4000;

/** SHA-256 in lowercase hex, as the server keeps it; null where the browser has no crypto (plain HTTP). */
export async function fingerprintOf(file: Blob): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A bank's CSV is no paper: it goes in through the statement import. */
export const isCsv = (file: { name: string; type: string }) => file.type === "text/csv" || /\.csv$/i.test(file.name);
export const isPhoto = (file: { name: string; type: string }) => file.type !== "application/pdf" && !/\.pdf$/i.test(file.name);
const canShrink = (file: File) => /^image\/(?!tiff)/i.test(file.type) || /\.(jpe?g|jfif|png|webp|heic|heif)$/i.test(file.name);

/** The size that keeps the longest side within the limit, without ever growing the photo. */
export function fitWithin(width: number, height: number, longSide = LONG_SIDE): { width: number; height: number } {
  const scale = Math.min(1, longSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** A photo over the limit, redrawn as a JPEG the way up it was taken; null when this browser cannot open it. */
export async function shrinkPhoto(file: File): Promise<File | null> {
  if (!canShrink(file) || typeof createImageBitmap !== "function") return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    // A JPEG has no transparency: what was see-through is paper.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob || blob.size === 0 || blob.size > MAX_FILE_BYTES) return null;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}
