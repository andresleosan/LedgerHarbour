import { useEffect, useRef, useState, type RefObject } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { parsePounds } from "@/modules/accounting/money";
import { focusFirstInvalid } from "@/ui/primitives";

export type Copy = typeof messages.en.bank;

/** What every section of the bank page needs: where to call, the words, the language and whether the viewer may change things. */
export interface Ctx {
  api: string;
  businessId: string;
  copy: Copy;
  locale: SupportedLocale;
  /** False for a read-only member: every write control is left out. */
  canEdit: boolean;
  hrefFor: (path: string) => string;
  /** A write answered 403: the page switches to read-only. */
  onForbidden: () => void;
}

export type Sent<T> = { ok: true; body: T } | { ok: false; code?: string };

export const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);
export const today = () => new Date().toLocaleDateString("en-CA");

/** Pounds as the amount input emits them ("1250.40", "-250.00"), as pence; null when it is not an amount. */
export function typedPounds(text: string): number | null {
  try {
    return parsePounds(text.trim().replace(/^(-?)£/, "$1").replace(/,/g, ""));
  } catch {
    return null;
  }
}

export async function send<T>(ctx: Pick<Ctx, "onForbidden">, url: string, method: "POST" | "PATCH", body: unknown): Promise<Sent<T>> {
  try {
    const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
    if (response.status === 403) ctx.onForbidden();
    return response.ok ? { ok: true, body: payload as T } : { ok: false, code: payload.error?.code };
  } catch {
    return { ok: false, code: "network" };
  }
}

export const errorText = (copy: Copy, code: string | undefined) => code && code in copy.errors ? copy.errors[code as keyof Copy["errors"]] : copy.page.saveError;

export interface Load<T> { data: T | null; loading: boolean; failed: boolean; reload: () => void }

/** Loads a JSON endpoint; `reload` fetches it again and keeps the old data on screen meanwhile. */
export function useLoad<T>(url: string): Load<T> {
  const [tick, setTick] = useState(0);
  const key = `${url}#${tick}`;
  const [state, setState] = useState<{ key: string; data: T | null; failed: boolean }>({ key: "", data: null, failed: false });
  useEffect(() => {
    let current = true;
    fetch(url)
      .then((response) => { if (!response.ok) throw new Error(); return response.json() as Promise<T>; })
      .then((data) => { if (current) setState({ key, data, failed: false }); })
      .catch(() => { if (current) setState((previous) => ({ key, data: previous.data, failed: true })); });
    return () => { current = false; };
  }, [url, key]);
  return { data: state.data, loading: state.key !== key, failed: state.key === key && state.failed, reload: () => setTick((value) => value + 1) };
}

/**
 * Field errors of one form. A submit that found errors sets a new object; once it is on screen the keyboard goes to the
 * first control marked invalid (`aria-invalid` is only in the DOM after the render, hence the effect).
 */
export function useFocusOnErrors(errors: object): RefObject<HTMLFormElement | null> {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (Object.keys(errors).length > 0 && formRef.current) focusFirstInvalid(formRef.current);
  }, [errors]);
  return formRef;
}
