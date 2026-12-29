import { messages, type SupportedLocale } from "@/i18n/config";

/** What the browser shows by itself; the server only hands over the rest (download/disposition.ts). */
const SHOWN: readonly string[] = ["application/pdf", "image/jpeg", "image/png"];

export const downloadHref = (documentId: string) => `/api/documents/${documentId}/download`;

/** Pressing a paper's line opens the paper: in another tab, or as a download when the browser cannot show it. */
export function openPaper(documentId: string, mimeType: string): void {
  if (SHOWN.includes(mimeType)) window.open(`${downloadHref(documentId)}?inline=1`, "_blank", "noopener");
  else window.location.assign(downloadHref(documentId));
}

/** What pressing it does, for whoever goes by ear. */
export const openingText = (mimeType: string, locale: SupportedLocale) => (SHOWN.includes(mimeType) ? messages[locale].documentList.seePaperHint : messages[locale].documentList.download);
