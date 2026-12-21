import { createCanvas, loadImage } from "@napi-rs/canvas";
import { loadPdf } from "../documents/pdf.ts";

/** The first page as the PNG the reader itself would send to the model. */
export async function renderFirstPage(pdf: Uint8Array) {
  const [page] = await loadPdf(pdf);
  return page.render();
}

/**
 * JPEG of a rendered page. The degraded version imitates a poor phone photo:
 * a slight turn, blur, low contrast and heavy compression.
 */
export async function degradeToJpeg(png: Uint8Array, degraded: boolean) {
  const image = await loadImage(Buffer.from(png));
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = degraded ? "#d8d4cc" : "#ffffff";
  ctx.fillRect(0, 0, image.width, image.height);
  if (degraded) {
    ctx.filter = "blur(1.6px) contrast(55%) brightness(105%)";
    ctx.translate(image.width / 2, image.height / 2);
    ctx.rotate((1.5 * Math.PI) / 180);
    ctx.translate(-image.width / 2, -image.height / 2);
  }
  ctx.drawImage(image, 0, 0);
  return canvas.toBuffer("image/jpeg", degraded ? 22 : 88);
}
