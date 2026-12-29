"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useUiText } from "./use-ui-text";

interface ToastInput { message: string; tone?: "success" | "info"; /** A way back («Undo»), only for what can also be undone somewhere else: a toast goes away. */ action?: { label: string; run(): void } }
interface ToastItem extends ToastInput { id: number }
interface ToastApi { show(input: ToastInput): void }

const TOAST_MS = 6000;
/** One with something to press waits longer. */
const ACTION_MS = 12_000;
const MAX_TOASTS = 3;
/** On a phone they would pile up over the next button: the new one takes the place of the last. */
const PHONE = "(max-width: 899.98px)";
const ToastContext = createContext<ToastApi | null>(null);

/** `toast.show({ message })`. Success after an action is a toast; errors never are. */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast needs a ToastProvider (the app and platform shells mount one).");
  return api;
}

function ToastView({ item, onDismiss }: { item: ToastItem; onDismiss(id: number): void }) {
  const { ui } = useUiText();
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return undefined;
    const timer = setTimeout(() => onDismiss(item.id), item.action ? ACTION_MS : TOAST_MS);
    return () => clearTimeout(timer);
  }, [paused, item.id, item.action, onDismiss]);
  const path = (item.tone ?? "success") === "success" ? "M12 21a9 9 0 100-18 9 9 0 000 18zM8 12.5l3 3 5-6" : "M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v6M12 7.5v.01";
  return (
    <div className="lh-toast" onPointerEnter={(event) => { if (event.pointerType === "mouse") setPaused(true); }} onPointerLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <svg className="lh-toast-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span className="lh-toast-message" onClick={item.action ? undefined : () => onDismiss(item.id)}>{item.message}</span>
      {item.action ? <button type="button" className="lh-toast-action" onClick={() => { onDismiss(item.id); item.action!.run(); }}>{item.action.label}</button> : null}
      <button type="button" className="lh-toast-dismiss" aria-label={ui.common.dismiss} onClick={() => onDismiss(item.id)}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </button>
    </div>
  );
}

/**
 * The live region is always in the DOM and has no role: 37 e2e specs query an unscoped getByRole("status"),
 * and a permanent role="status" here would make each of them ambiguous.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id: number) => setItems((current) => current.filter((item) => item.id !== id)), []);
  const show = useCallback((input: ToastInput) => {
    const id = nextId.current++;
    setItems((current) => [...current, { ...input, id }].slice(window.matchMedia?.(PHONE).matches ? -1 : -MAX_TOASTS));
  }, []);
  // On a phone it lies over the page's own buttons: whoever goes on to another field has read it. One with a way back stays.
  useEffect(() => {
    const moveOn = () => { if (window.matchMedia?.(PHONE).matches) setItems((current) => (current.some((item) => !item.action) ? current.filter((item) => item.action) : current)); };
    document.addEventListener("input", moveOn);
    return () => document.removeEventListener("input", moveOn);
  }, []);
  const api = useMemo<ToastApi>(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="lh-toast-region" aria-live="polite">
        {items.map((item) => <ToastView key={item.id} item={item} onDismiss={dismiss} />)}
      </div>
    </ToastContext.Provider>
  );
}
