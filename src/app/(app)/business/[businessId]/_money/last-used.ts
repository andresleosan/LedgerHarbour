const keyOf = (businessId: string, what: string) => `lh-last:${businessId}:${what}`;

/** The category chosen last time on this device; "" when there is none or it is no longer offered. */
export function lastUsed(businessId: string, what: string, offered: readonly { id: string }[]): string {
  try {
    const id = window.localStorage.getItem(keyOf(businessId, what)) ?? "";
    return offered.some((item) => item.id === id) ? id : "";
  } catch {
    return "";
  }
}

export function keepLast(businessId: string, what: string, id: string): void {
  try { window.localStorage.setItem(keyOf(businessId, what), id); } catch { /* private window */ }
}
