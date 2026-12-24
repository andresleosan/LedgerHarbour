// Can this PC open documents at all? An antivirus, a policy of Windows or a missing file can stop the process that
// opens them (sandbox.ts). It is asked before any job is taken: a paper is never opened without that process.
import { loadPdf } from "./pdf.ts";
import { SandboxError, withDocuments } from "./sandbox.ts";

/** A page with one line and one box, invented. */
function smallPdf() {
  const content = "BT /F 12 Tf 40 700 Td (Test page) Tj ET 40 600 100 20 re f";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 800]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>",
    `<</Length ${content.length}>>stream\n${content}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let text = "%PDF-1.7\n";
  const at = objects.map((object, i) => {
    const start = text.length;
    text += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return start;
  });
  const start = text.length;
  text += `xref\n0 6\n0000000000 65535 f \n${at.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`;
  return new TextEncoder().encode(text);
}

/** Opens and draws a page of our own. Null when it works; if not, the code of what went wrong. */
export function checkDocuments(signal?: AbortSignal): Promise<string | null> {
  return withDocuments({ warm: false }, async (session) => {
    if (signal) session.follow(signal);
    try {
      const [page] = await loadPdf(smallPdf());
      await page.render();
      return null;
    } catch (error) {
      return error instanceof SandboxError ? error.code : (session.failed ?? "ended");
    }
  });
}

/** What `status`, the local page and the tray icon are told. */
export type DocumentsReason = "documents_denied" | "documents_missing" | "documents_ended";
export const documentsReason = (code: string): DocumentsReason =>
  code === "EPERM" || code === "EACCES" ? "documents_denied" : code === "ENOENT" || code === "MODULE_NOT_FOUND" ? "documents_missing" : "documents_ended";
