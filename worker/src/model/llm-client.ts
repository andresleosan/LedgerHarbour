import {
  LlmError,
  type LlmClient,
  type LlmRequest,
  type RoleConfig,
} from "../types.ts";
import { createPromptClient } from "./prompt-client.ts";

/** Longest a single model request may take when the config does not say. */
export const DEFAULT_REQUEST_TIMEOUT_SECONDS = 600;

type Choice = { finish_reason?: unknown; message?: { content?: unknown } };

/**
 * Joins a streamed (server-sent events) answer into one choice. Streaming keeps
 * the connection busy while the model writes, so a long reading never trips
 * the HTTP client's idle limits; only the request's own timeout ends it.
 */
function joinStream(text: string): Choice {
  let content = "";
  let finish: unknown = null;
  let seen = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    const choice = JSON.parse(data).choices?.[0];
    if (!choice) continue;
    seen = true;
    const piece = choice.delta?.content ?? choice.message?.content;
    if (typeof piece === "string") content += piece;
    if (choice.finish_reason) finish = choice.finish_reason;
  }
  if (!seen) throw new SyntaxError("empty stream");
  return { finish_reason: finish, message: { content } };
}

/** Address and key of the engine; the key, when there is one, is never logged. */
export type EndpointSource = () => { baseUrl: string; apiKey: string | null };

function localEndpoint(baseUrl: string) {
  const endpoint = new URL(baseUrl.replace(/\/$/, "") + "/chat/completions");
  if (
    !["localhost", "127.0.0.1"].includes(endpoint.hostname) ||
    !["http:", "https:"].includes(endpoint.protocol)
  )
    throw new Error("Local model required");
  return endpoint;
}

/**
 * `source` gives the address and key at each request: the managed
 * llama-server gets a new port and key every time it starts.
 */
export function createLlmClient(
  role: RoleConfig,
  fetchImpl = fetch,
  source?: EndpointSource,
): LlmClient {
  // Checked once up front so a bad configuration fails at start.
  localEndpoint(role.baseUrl);
  const timeoutMs =
    (role.requestTimeoutSeconds ?? DEFAULT_REQUEST_TIMEOUT_SECONDS) * 1000;
  if (role.promptFormat)
    return createPromptClient(
      { ...role, promptFormat: role.promptFormat },
      timeoutMs,
      fetchImpl,
      source ?? (() => ({ baseUrl: role.baseUrl, apiKey: null })),
    );
  return {
    supportsImages: role.images,
    async completeJson<T>(request: LlmRequest<T>) {
      const images = request.images ?? [];
      if (images.length && !role.images)
        throw new LlmError("model_unavailable");
      const content = images.length
        ? [
            { type: "text", text: request.user },
            ...images.map((bytes) => {
              const mime =
                bytes[0] === 255 && bytes[1] === 216
                  ? "image/jpeg"
                  : "image/png";
              return {
                type: "image_url",
                image_url: {
                  url:
                    "data:" +
                    mime +
                    ";base64," +
                    Buffer.from(bytes).toString("base64"),
                },
              };
            }),
          ]
        : request.user;
      const body = {
        ...(request.thinking === "low" ? role.thinkingLowBody : role.extraBody),
        model: role.model,
        temperature: 0,
        // The engine reuses what it holds of an earlier request by default, and the answer then depends on which paper
        // came before (measured: 2 papers of 5 read otherwise).
        cache_prompt: false,
        max_tokens: request.maxTokens,
        stream: true,
        response_format: {
          type: "json_schema",
          json_schema: { name: "answer", strict: true, schema: request.schema },
        },
        messages: [
          { role: "system", content: request.system },
          { role: "user", content },
        ],
      };
      // The job's own signal (shutdown, lost lease) wins; the timeout means the
      // engine stopped answering in time.
      const signal = request.signal
        ? AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      const current = source?.() ?? { baseUrl: role.baseUrl, apiKey: null };
      const endpoint = localEndpoint(current.baseUrl);
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(current.apiKey ? { Authorization: "Bearer " + current.apiKey } : {}),
          },
          redirect: "error",
          signal,
          body: JSON.stringify(body),
        });
      } catch {
        request.signal?.throwIfAborted();
        throw new LlmError("model_unavailable");
      }
      if (!response.ok) {
        // llama-server refuses a request larger than its context instead of cutting it. That is
        // "too long", which the pipelines split, not a wrong answer. The body is only looked at for that code.
        const refusal = response.status === 400 ? await response.text().catch(() => "") : "";
        if (/exceed_context_size/.test(refusal)) throw new LlmError("cut_off");
        await response.body?.cancel().catch(() => undefined);
        throw new LlmError(
          response.status >= 500 ? "model_unavailable" : "invalid_answer",
        );
      }
      let payload: string;
      try {
        payload = await response.text();
      } catch {
        request.signal?.throwIfAborted();
        throw new LlmError("model_unavailable");
      }
      let choice: Choice;
      try {
        choice = (response.headers.get("content-type") ?? "").includes(
          "text/event-stream",
        )
          ? joinStream(payload)
          : JSON.parse(payload).choices[0];
      } catch {
        throw new LlmError("invalid_answer");
      }
      try {
        if (choice.finish_reason === "length") throw new LlmError("cut_off");
        const text = choice.message?.content;
        if (typeof text !== "string" || text.trim() === "")
          throw new LlmError("refused");
        return request.parse.parse(JSON.parse(text));
      } catch (e) {
        request.signal?.throwIfAborted();
        if (e instanceof LlmError) throw e;
        throw new LlmError("invalid_answer");
      }
    },
  };
}
