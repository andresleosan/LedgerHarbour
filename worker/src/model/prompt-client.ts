import { LlmError, type LlmClient, type LlmRequest, type PromptFormat, type RoleConfig } from "../types.ts";
import type { EndpointSource } from "./llm-client.ts";
import { isStuck, writePrompt } from "./prompt-format.ts";

/** One event of llama-server's /completion stream. */
interface Piece {
  content?: unknown;
  stop?: unknown;
  stop_type?: unknown;
  error?: unknown;
}
const PROPS_MS = 10_000;

/**
 * Client for a managed llama-server that writes the prompt itself (see prompt-format.ts). It asks /completion, where
 * the schema holds the answer from its first token whatever the model's chat template is.
 */
export function createPromptClient(
  role: RoleConfig & { promptFormat: PromptFormat },
  timeoutMs: number,
  fetchImpl: typeof fetch,
  source: EndpointSource,
): LlmClient {
  return {
    supportsImages: role.images,
    async completeJson<T>(request: LlmRequest<T>) {
      const images = request.images ?? [];
      if (images.length && !role.images) throw new LlmError("model_unavailable");
      const { baseUrl, apiKey } = source();
      const root = new URL(baseUrl);
      if (!["localhost", "127.0.0.1"].includes(root.hostname) || root.protocol !== "http:") throw new Error("Local model required");
      const headers = { "Content-Type": "application/json", ...(apiKey ? { Authorization: "Bearer " + apiKey } : {}) };
      /** Lets go of the engine when this side has seen enough. */
      const enough = new AbortController();
      const signal = AbortSignal.any([
        enough.signal,
        AbortSignal.timeout(timeoutMs),
        ...(request.signal ? [request.signal] : []),
      ]);
      let response: Response;
      try {
        // The picture mark is new at every start, so no document can carry it.
        let marker = "";
        if (images.length) {
          const props = await fetchImpl(new URL("/props", root), {
            headers,
            redirect: "error",
            signal: AbortSignal.any([signal, AbortSignal.timeout(PROPS_MS)]),
          });
          marker = String(((await props.json()) as { media_marker?: unknown }).media_marker ?? "");
          if (!marker) throw new Error("no picture mark");
        }
        const prompt = writePrompt(role.promptFormat, {
          system: request.system,
          user: request.user,
          images: images.length,
          marker,
          schema: request.schema,
        });
        response = await fetchImpl(new URL("/completion", root), {
          method: "POST",
          headers,
          redirect: "error",
          signal,
          body: JSON.stringify({
            prompt: images.length
              ? { prompt_string: prompt, multimodal_data: images.map((bytes) => Buffer.from(bytes).toString("base64")) }
              : prompt,
            json_schema: request.schema,
            temperature: 0,
            n_predict: request.maxTokens,
            // Nothing of a document is kept for the next request.
            cache_prompt: false,
            stream: true,
          }),
        });
      } catch {
        request.signal?.throwIfAborted();
        throw new LlmError("model_unavailable");
      }
      if (!response.ok) {
        // Only looked at for "larger than the context", which the pipelines split.
        const refusal = response.status === 400 ? await response.text().catch(() => "") : "";
        await response.body?.cancel().catch(() => undefined);
        if (/exceed_context_size/.test(refusal)) throw new LlmError("cut_off");
        throw new LlmError(response.status >= 500 ? "model_unavailable" : "invalid_answer");
      }

      let text = "";
      let end: unknown = null;
      try {
        const decoder = new TextDecoder();
        let rest = "";
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          const lines = (rest + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
          rest = lines.pop() ?? "";
          for (const line of lines) {
            const data = /^data:\s*(\{.*)$/.exec(line)?.[1];
            if (!data) continue;
            const piece = JSON.parse(data) as Piece;
            if (piece.error) throw new LlmError("model_unavailable");
            if (typeof piece.content === "string") text += piece.content;
            if (piece.stop === true) end = piece.stop_type ?? "eos";
          }
          if (isStuck(text)) throw new LlmError("invalid_answer");
        }
      } catch (error) {
        enough.abort();
        request.signal?.throwIfAborted();
        if (error instanceof LlmError) throw error;
        throw new LlmError(error instanceof SyntaxError ? "invalid_answer" : "model_unavailable");
      }
      // Without its last event the answer was cut by the engine going away.
      if (end === null) throw new LlmError("model_unavailable");
      if (end === "limit") throw new LlmError("cut_off");
      if (!text.trim()) throw new LlmError("refused");
      try {
        return request.parse.parse(JSON.parse(text));
      } catch {
        throw new LlmError("invalid_answer");
      }
    },
  };
}
