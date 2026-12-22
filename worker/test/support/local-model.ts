import { vi, type Mock } from "vitest";
import type { LlmClient, LlmRequest, PipelineDeps } from "../../src/types.ts";

export type Sensitive = { kind: "PERSONA" | "DIRECCION" | "CUENTA"; value: string };
/** Whether a call is the cleaner looking for private data, not a reading nor a proposal. */
export const isFinder = (request: Pick<LlmRequest<unknown>, "schema">) =>
  "items" in ((request.schema.properties ?? {}) as Record<string, unknown>);

/** A local model whose cleaning pass finds `sensitive` and that answers everything else with `completeJson`. */
export function withFinder(completeJson: Mock, sensitive: Sensitive[] | Error = [], supportsImages = false): PipelineDeps {
  const llm = {
    supportsImages,
    completeJson: async (request: LlmRequest<unknown>) => {
      if (!isFinder(request)) return completeJson(request);
      if (sensitive instanceof Error) throw sensitive;
      return { items: sensitive.filter(({ value }) => request.user.includes(value)) };
    },
  } as unknown as LlmClient;
  return { llm, ctx: { signal: new AbortController().signal, progress: vi.fn(), betweenSteps: vi.fn(async () => {}) } };
}
