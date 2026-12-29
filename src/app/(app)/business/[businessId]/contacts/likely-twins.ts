const COMPANY = /\s+(ltd|limited|plc|llp)$/;
const bare = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(COMPANY, "").replace(/ /g, "");

/** The first two suppliers whose names only differ in signs, spaces or a final «Ltd». The one with more invoices is kept. They may still be two. */
export function likelyTwins(suppliers: readonly { id: string; name: string; invoices: number }[]): { fromId: string; intoId: string } | undefined {
  const seen = new Map<string, (typeof suppliers)[number]>();
  for (const supplier of suppliers) {
    const key = bare(supplier.name);
    const twin = seen.get(key);
    if (key && twin) return twin.invoices >= supplier.invoices ? { fromId: supplier.id, intoId: twin.id } : { fromId: twin.id, intoId: supplier.id };
    seen.set(key, supplier);
  }
  return undefined;
}
