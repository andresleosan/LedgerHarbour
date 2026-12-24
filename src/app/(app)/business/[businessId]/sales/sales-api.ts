import { useEffect, useState } from "react";

import type { SupportedLocale, messages } from "@/i18n/config";
import type { InvoiceView } from "@/modules/sales/invoices";
import type { Settlement, Taking } from "@/modules/sales/types";
import { focusFirstInvalid } from "@/ui/primitives";

export type { InvoiceView, Settlement, Taking };
export type SalesCopy = typeof messages.en.sales;
export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; code?: string; /** With ALREADY_SAVED: what an earlier try saved. */ saved?: unknown };

export async function callApi<T>(url: string, method: "GET" | "POST" | "PUT" = "GET", body?: unknown): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return { ok: true, data: (await response.json().catch(() => null)) as T };
    const payload = (await response.json().catch(() => ({}))) as { error?: { code?: string; saved?: unknown } };
    return { ok: false, status: response.status, code: payload.error?.code, saved: payload.error?.saved };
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

/**
 * Moves focus to the first field the last submit marked invalid, once React has drawn the errors.
 * A choice group (Yes / No) has no aria-invalid on its inputs, so its wrapper carries data-invalid instead.
 */
export function focusInvalidSoon(form: HTMLFormElement | null): void {
  if (!form) return;
  window.setTimeout(() => {
    if (form.querySelector('[aria-invalid="true"]')) focusFirstInvalid(form);
    else form.querySelector<HTMLElement>('[data-invalid="true"] input')?.focus();
  }, 0);
}

/** False on the server and during hydration, true afterwards: a form that starts from today's date waits for it, so the server and browser markup agree. */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

export type SectionProps = {
  copy: SalesCopy;
  locale: SupportedLocale;
  businessId: string;
  /** False for a viewer, and after a 403 on a write. Decides what is shown; the server still authorises every request. */
  canEdit: boolean;
  onForbidden: () => void;
};
