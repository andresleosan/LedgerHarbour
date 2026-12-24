"use client";

import { useConfirm } from "./ConfirmDialog";
import type { SendKey } from "./form-memory";
import { fillText } from "./use-capture-text";
import { useUiText } from "./use-ui-text";

/** What any of the app's senders gives back; `saved` comes with ALREADY_SAVED. */
export type KeyedResult = { ok: true } | { ok: false; status: number; code?: string; saved?: unknown };

/**
 * Sends a new record with its key. When a try before this one was saved after all, though its answer never came, it says
 * which and asks: another one is only made when the person wants it. `kept` is the one already there, when that is enough.
 */
export function useKeyedSave(sendKey: SendKey) {
  const confirm = useConfirm();
  const { ui } = useUiText();
  return async <Result extends KeyedResult>(body: Record<string, unknown>, post: (body: Record<string, unknown>) => Promise<Result>, nameOf: (saved: unknown) => string): Promise<{ result: Result } | { kept: unknown }> => {
    for (;;) {
      const clientKey = sendKey.of(body);
      const previousKeys = sendKey.before();
      const result = await post({ clientKey, ...(previousKeys.length > 0 ? { previousKeys } : {}), ...body });
      if (result.ok) return { result };
      if (result.status >= 400 && result.status < 500) sendKey.refused();
      if (result.code !== "ALREADY_SAVED") return { result };
      const another = await confirm({ title: ui.saved.title, body: fillText(ui.saved.body, { what: nameOf(result.saved) }), confirmLabel: ui.saved.another, cancelLabel: ui.saved.keep, tone: "default", focus: "cancel" });
      if (!another) { sendKey.done(); return { kept: result.saved }; }
      sendKey.another();
    }
  };
}
