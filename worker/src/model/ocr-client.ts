import type { IndependentReader } from "../pipelines/independent.ts";
import { LlmError } from "../types.ts";
import type { EndpointSource } from "./llm-client.ts";

/** Longest a page may take; it takes about one second on the card (measured). */
export const OCR_TIMEOUT_MS = 60_000;
/** Longest text of a page: a statement page of 65 movements takes about 3500 tokens. */
export const OCR_MAX_TOKENS = 5120;
/** What PaddleOCR-VL is trained to be asked for the plain text of an image. */
const PROMPT = "OCR:";

/**
 * The text of a page image from the managed OCR engine. `ready` starts it when
 * needed and rejects when it cannot run. A text cut short, empty or from an
 * engine that does not answer is an error, never a shorter text.
 */
export function createOcrReader(
  ready: () => Promise<void>,
  endpoint: EndpointSource,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = OCR_TIMEOUT_MS,
): IndependentReader {
  return {
    async readText(image, signal) {
      await ready();
      signal?.throwIfAborted();
      const { baseUrl, apiKey } = endpoint();
      const url = new URL(baseUrl.replace(/\/$/, "") + "/chat/completions");
      if (url.hostname !== "127.0.0.1") throw new Error("Local model required");
      const mime = image[0] === 255 && image[1] === 216 ? "image/jpeg" : "image/png";
      const timeout = AbortSignal.timeout(timeoutMs);
      let choice: { finish_reason?: unknown; message?: { content?: unknown } } | undefined;
      try {
        const response = await fetchImpl(url, {
          method: "POST",
          redirect: "error",
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: "Bearer " + apiKey } : {}),
          },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          body: JSON.stringify({
            temperature: 0,
            max_tokens: OCR_MAX_TOKENS,
            stream: false,
            messages: [
              {
                role: "user",
                content: [
                  { type: "image_url", image_url: { url: `data:${mime};base64,` + Buffer.from(image).toString("base64") } },
                  { type: "text", text: PROMPT },
                ],
              },
            ],
          }),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error("status " + response.status);
        }
        choice = ((await response.json()) as { choices?: (typeof choice)[] }).choices?.[0];
      } catch {
        signal?.throwIfAborted();
        throw new LlmError("model_unavailable");
      }
      if (choice?.finish_reason !== "stop") throw new LlmError("cut_off");
      const text = choice.message?.content;
      if (typeof text !== "string" || !text.trim()) throw new LlmError("invalid_answer");
      return text;
    },
  };
}
