/** A bank's CSV that was taken to «Subir»: the import page opens with it already chosen. Only in this tab's memory: after a reload there is none. */
let handed: { businessId: string; file: File } | null = null;

export function handFile(businessId: string, file: File): void { handed = { businessId, file }; }

/** The file handed to this business's import, once. */
export function takeHandedFile(businessId: string): File | null {
  if (handed?.businessId !== businessId) return null;
  const { file } = handed;
  handed = null;
  return file;
}
