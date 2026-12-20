import {
  LlmError,
  type LlmClient,
  type LlmRequest,
  type RoleConfig,
} from "../types.ts";
export function createLlmClient(
  role: RoleConfig,
  fetchImpl = fetch,
): LlmClient {
  const endpoint = new URL(
    role.baseUrl.replace(/\/$/, "") + "/chat/completions",
  );
  if (
    !["localhost", "127.0.0.1"].includes(endpoint.hostname) ||
    !["http:", "https:"].includes(endpoint.protocol)
  )
    throw new Error("Local model required");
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
        max_tokens: request.maxTokens,
        stream: false,
        response_format: {
          type: "json_schema",
          json_schema: { name: "answer", strict: true, schema: request.schema },
        },
        messages: [
          { role: "system", content: request.system },
          { role: "user", content },
        ],
      };
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          redirect: "error",
          signal: request.signal,
          body: JSON.stringify(body),
        });
      } catch {
        request.signal?.throwIfAborted();
        throw new LlmError("model_unavailable");
      }
      if (!response.ok)
        throw new LlmError(
          response.status >= 500 ? "model_unavailable" : "invalid_answer",
        );
      let payload: string;
      try {
        payload = await response.text();
      } catch {
        request.signal?.throwIfAborted();
        throw new LlmError("model_unavailable");
      }
      try {
        const choice = JSON.parse(payload).choices[0];
        if (choice.finish_reason === "length") throw new LlmError("cut_off");
        const text = choice.message.content;
        if (text === null || text.trim() === "") throw new LlmError("refused");
        return request.parse.parse(JSON.parse(text));
      } catch (e) {
        request.signal?.throwIfAborted();
        if (e instanceof LlmError) throw e;
        throw new LlmError("invalid_answer");
      }
    },
  };
}
