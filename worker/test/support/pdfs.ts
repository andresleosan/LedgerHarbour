// Invented PDFs written by hand, byte by byte: what no library would write.
import { deflateSync } from "node:zlib";

/** One page. Each object is "dictionary|content" and becomes a compressed stream, numbered from 6. */
export function rawPdf(content: string, objects: string[] = [], resources = ""): Uint8Array {
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n")];
  const at: number[] = [];
  const add = (body: Buffer) => {
    at.push(Buffer.concat(parts).length);
    parts.push(Buffer.from(`${at.length} 0 obj\n`), body, Buffer.from("\nendobj\n"));
  };
  const stream = (dict: string, data: string) => {
    const z = deflateSync(data);
    return Buffer.concat([Buffer.from(`<<${dict}/Length ${z.length}/Filter/FlateDecode>>stream\n`), z, Buffer.from("\nendstream")]);
  };
  add(Buffer.from("<</Type/Catalog/Pages 2 0 R>>"));
  add(Buffer.from("<</Type/Pages/Kids[3 0 R]/Count 1>>"));
  add(Buffer.from(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<<${resources}/Font<</F 5 0 R>>>>>>`));
  add(stream("", content));
  add(Buffer.from("<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"));
  for (const object of objects) add(stream(...(object.split("|") as [string, string])));
  const start = Buffer.concat(parts).length;
  parts.push(
    Buffer.from(
      `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`,
    ),
  );
  return new Uint8Array(Buffer.concat(parts));
}
/** Forms inside forms, ten times each: 2 KB that would take hours to draw. */
export const endlessPdf = () =>
  rawPdf(
    "/I Do",
    Array.from({ length: 9 }, (_, i) => `/Type/XObject/Subtype/Form/BBox[0 0 595 842]/Resources<</XObject<</I ${7 + i} 0 R>>>>|` + (i < 8 ? "/I Do " : "0 0 m 500 800 l S ").repeat(10)),
    "/XObject<</I 6 0 R>>",
  );
