/** Stored content types a browser may show inside a page. Anything else is only ever downloaded. */
const INLINE_TYPES: ReadonlySet<string> = new Set(["application/pdf", "image/jpeg", "image/png"]);

/**
 * How the download route presents a stored document. `mimeType` is the type stored at upload (checked against the
 * file's signature then), never one the caller supplies. Inline needs both the flag `inline=1` and one of the
 * three types above.
 */
export function dispositionFor(mimeType: string, inline: string | null): "inline" | "attachment" {
  return inline === "1" && INLINE_TYPES.has(mimeType) ? "inline" : "attachment";
}
