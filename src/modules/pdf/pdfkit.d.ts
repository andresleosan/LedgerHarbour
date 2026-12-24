// The part of pdfkit this module uses. pdfkit ships no types and the plan allows one new dependency only.
declare module "pdfkit" {
  interface PDFDocumentOptions {
    size?: string | [number, number];
    margin?: number;
    compress?: boolean;
    info?: Record<string, string | Date>;
  }
  class PDFDocument {
    constructor(options?: PDFDocumentOptions);
    page: { width: number; height: number; margins: { top: number; bottom: number; left: number; right: number } };
    x: number;
    y: number;
    on(event: "data", listener: (chunk: Uint8Array) => void): this;
    on(event: "end", listener: () => void): this;
    on(event: "error", listener: (error: Error) => void): this;
    font(name: string): this;
    fontSize(size: number): this;
    text(text: string, x?: number, y?: number, options?: { width?: number; align?: "left" | "right" | "center"; lineBreak?: boolean }): this;
    text(text: string, options?: { width?: number; align?: "left" | "right" | "center"; lineBreak?: boolean }): this;
    heightOfString(text: string, options?: { width?: number }): number;
    moveDown(lines?: number): this;
    moveTo(x: number, y: number): this;
    lineTo(x: number, y: number): this;
    lineWidth(width: number): this;
    strokeColor(color: string): this;
    stroke(): this;
    /** A JPEG or PNG, turned upright by its own EXIF orientation. */
    image(source: Buffer, x: number, y: number, options?: { fit?: [number, number] }): this;
    addPage(): this;
    end(): void;
  }
  export default PDFDocument;
}
