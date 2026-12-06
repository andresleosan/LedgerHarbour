import type { messages } from "@/i18n/config";
import type { InvoiceView } from "@/modules/sales/invoices";
import type { Settlement, Taking } from "@/modules/sales/types";

export type { InvoiceView, Settlement, Taking };
export type SalesCopy = typeof messages.en.sales;
export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; code?: string };

export async function callApi<T>(url: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return { ok: true, data: (await response.json().catch(() => null)) as T };
    const payload = (await response.json().catch(() => ({}))) as { error?: { code?: string } };
    return { ok: false, status: response.status, code: payload.error?.code };
  } catch {
    return { ok: false, status: 0, code: "network" };
  }
}

/** A POST that tells the page when the server refused because the person may only read. */
export const writer = (onForbidden: () => void) => async <T>(url: string, body: unknown): Promise<ApiResult<T>> => {
  const result = await callApi<T>(url, "POST", body);
  if (!result.ok && result.status === 403) onForbidden();
  return result;
};

export const errorText = (code: string | undefined, copy: SalesCopy): string =>
  code && code in copy.errors ? copy.errors[code as keyof SalesCopy["errors"]] : copy.errors.generic;

export type SectionProps = {
  copy: SalesCopy;
  locale: string;
  businessId: string;
  readOnly: boolean;
  onForbidden: () => void;
};
