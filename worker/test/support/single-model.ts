// The model switch of a reader with only one engine, with a pretend engine and client.
import type { LocalRuntime } from "../../src/model/runtime.ts";
import { createModelSwitch } from "../../src/model/model-switch.ts";
import type { LlmClient, ReaderConfig } from "../../src/types.ts";

const RUNTIME: LocalRuntime = {
  identifier: "pretend",
  ensureReady: async () => undefined,
  stop: async () => undefined,
  state: () => "ready",
  reason: () => null,
  device: () => "gpu",
  tokensPerSecond: () => null,
  endpoint: () => ({ baseUrl: "http://127.0.0.1:9/v1", apiKey: null }),
};
const LLM: LlmClient = { supportsImages: true, completeJson: async () => ({}) as never };

export function singleModel(options: { runtime?: Partial<LocalRuntime>; llm?: LlmClient; config?: ReaderConfig } = {}) {
  const base = options.config;
  const role = { baseUrl: "http://127.0.0.1:9/v1", model: "pretend", images: true, extraBody: {}, thinkingLowBody: {} };
  return createModelSwitch({
    config: {
      dataDir: base?.dataDir ?? "unused",
      kinds: base?.kinds ?? ["line_proposal", "invoice_read", "statement_read"],
      roles: base?.roles ?? { reader: role },
      runtime: { ...(base?.runtime ?? ({} as ReaderConfig["runtime"])), manage: false },
    },
    makeRuntime: () => ({ ...RUNTIME, ...options.runtime }),
    makeLlm: () => options.llm ?? LLM,
    log: { info() {}, warn() {} },
  });
}
