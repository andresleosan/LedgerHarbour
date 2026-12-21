import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bodiesFor, estimateMemory, scanCatalog, type CatalogOptions, type ModelSettings } from "../src/model/catalog.ts";
import type { GgufInfo } from "../src/model/gguf.ts";
import { placeModel } from "../src/model/llama-server.ts";

let home: string;
beforeEach(async () => void (home = await mkdtemp(join(tmpdir(), "lh-catalog-"))));
afterEach(() => rm(home, { recursive: true, force: true }));

/** A GGUF header with texts, whole numbers and booleans only. */
function gguf(entries: Record<string, string | number | boolean>, padding = 0) {
  const u32 = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v);
    return b;
  };
  const u64 = (v: number) => Buffer.concat([u32(v), u32(0)]);
  const text = (v: string) => Buffer.concat([u64(Buffer.byteLength(v)), Buffer.from(v)]);
  const list = Object.entries(entries);
  return Buffer.concat([
    Buffer.from("GGUF"), u32(3), u64(0), u64(list.length),
    ...list.map(([k, v]) =>
      Buffer.concat([
        text(k),
        typeof v === "string" ? Buffer.concat([u32(8), text(v)]) : typeof v === "number" ? Buffer.concat([u32(4), u32(v)]) : Buffer.concat([u32(7), Buffer.from([+v])]),
      ]),
    ),
    Buffer.alloc(padding),
  ]);
}
const model = (arch: string, more: Record<string, string | number> = {}, padding = 0) =>
  gguf(
    {
      "general.architecture": arch,
      "general.type": "model",
      [arch + ".block_count"]: 10,
      [arch + ".context_length"]: 65536,
      [arch + ".embedding_length"]: 1024,
      [arch + ".attention.head_count"]: 8,
      ...more,
    },
    padding,
  );
const projector = (dim = 1024) =>
  gguf({ "general.architecture": "clip", "general.type": "mmproj", "clip.has_vision_encoder": true, "clip.vision.projection_dim": dim });
const put = async (path: string, bytes: Buffer) => {
  await mkdir(dirname(join(home, path)), { recursive: true });
  await writeFile(join(home, path), bytes);
};

const base = (file = "~/LedgerHarbour-Models/main/main-00001-of-00002.gguf"): ModelSettings => ({
  runtime: {
    manage: true,
    engine: "llama-server",
    command: "lms",
    args: ["--load-mode", "none"],
    healthUrl: "http://127.0.0.1:1234/v1/models",
    minFreeVramMb: 7200,
    fullGpuFreeVramMb: 20000,
    allowCpu: false,
    gpuOffload: { partial: 0.15, full: 0.8 },
    minTokensPerSecond: 5,
    startTimeoutSeconds: 120,
    llamaServer: {
      executable: "~/engine/llama-server.exe",
      libraryDirs: ["~/cuda"],
      model: file,
      mmproj: "~/LedgerHarbour-Models/main/mmproj-main.gguf",
      contextLength: 16384,
      expertLayers: 40,
      vramBaseMb: 4700,
      vramPerLayerMb: 370,
      vramMarginMb: 2500,
    },
  },
  roles: {
    reader: {
      baseUrl: "http://127.0.0.1:1234/v1",
      model: "reader",
      images: true,
      extraBody: { reasoning_effort: "none", top_k: 20 },
      thinkingLowBody: { reasoning_effort: "low" },
    },
  },
});
async function putMain(folder = "LedgerHarbour-Models/main") {
  await put(folder + "/main-00001-of-00002.gguf", model("mainarch"));
  await put(folder + "/main-00002-of-00002.gguf", gguf({ "split.no": 1 }));
  await put(folder + "/mmproj-main.gguf", projector());
}
const scan = (options: CatalogOptions = {}, settings = base()) => scanCatalog(settings, { home, ...options });

it("lists whole models once, by file name, with the configured one first and untouched", async () => {
  await putMain();
  await putMain(".lmstudio/models/Copy/main");
  await put("LedgerHarbour-Models/main/main-LoRA.gguf", gguf({ "general.architecture": "mainarch", "general.type": "adapter", "adapter.type": "lora" }));
  await put(".lmstudio/models/pub/Misleading-27B/pub/small/small-Q4.gguf", model("other"));
  await put(".lmstudio/models/pub/Misleading-27B/pub/small/mmproj-small.gguf", projector());
  const found = await scan();
  expect(found.map((m) => [m.name, m.source, m.images, m.isDefault])).toEqual([
    ["main", "LedgerHarbour-Models", true, true],
    ["small-Q4", "LM Studio", true, false],
  ]);
  expect(found[0].settings).toEqual(base());
  for (const m of found) expect(m.id).toMatch(/^m-[0-9a-f]{16}$/);
  const small = found[1].settings;
  const folder = join(home, ".lmstudio/models/pub/Misleading-27B/pub/small");
  expect(small.runtime.llamaServer).toMatchObject({ model: join(folder, "small-Q4.gguf"), mmproj: join(folder, "mmproj-small.gguf"), expertLayers: 0 });
  expect(small.runtime.minFreeVramMb).toBe(small.runtime.llamaServer!.vramBaseMb + 2500);
  expect(small.runtime.args).toEqual(["--load-mode", "none"]);
});

it("keeps the id when a model moves, and prefers the configured copy wherever it is", async () => {
  await putMain();
  await putMain(".lmstudio/models/Copy/main");
  const [a] = await scan();
  const [b, ...rest] = await scan({}, base("~/.lmstudio/models/Copy/main/main-00001-of-00002.gguf"));
  expect(b.id).toBe(a.id);
  expect(b.source).toBe("LM Studio");
  expect(rest).toEqual([]);
});

it("leaves out incomplete, unreadable, embedding and too small models", async () => {
  await putMain();
  await put("LedgerHarbour-Models/a/half-00001-of-00003.gguf", model("other"));
  await put("LedgerHarbour-Models/a/half-00003-of-00003.gguf", model("other"));
  await put("LedgerHarbour-Models/b/broken.gguf", Buffer.from("GGUF but not really"));
  await put("LedgerHarbour-Models/c/embedder.gguf", model("other", { "other.pooling_type": 3 }));
  await put("LedgerHarbour-Models/c/bert.gguf", model("nomic-bert"));
  await put("LedgerHarbour-Models/d/short.gguf", model("other", { "other.context_length": 2048 }));
  await put("LedgerHarbour-Models/e/vague.gguf", gguf({ "general.architecture": "other" }));
  expect((await scan()).map((m) => m.name)).toEqual(["main"]);
});

it("leaves out models that only transcribe, by architecture, name or file, and no others", async () => {
  await putMain();
  await put("LedgerHarbour-Models/a/plain.gguf", model("paddleocr"));
  await put("LedgerHarbour-Models/b/other.gguf", model("qwen2vl", { "general.name": "olmOCR 7B" }));
  await put("LedgerHarbour-Models/c/GLM-OCR-Q8_0.gguf", model("glm4"));
  await put("LedgerHarbour-Models/d/Democracy-7B.gguf", model("llama"));
  const found = await scanCatalog(base(), { home });
  expect(found.filter((m) => !m.isDefault).map((m) => m.name)).toEqual(["Democracy-7B"]);
});

it("pairs a projector only with the model it was made for", async () => {
  await putMain();
  await put("LedgerHarbour-Models/x/alpha-Q4.gguf", model("alpha"));
  await put("LedgerHarbour-Models/x/mmproj-alpha.gguf", projector(2048));
  await put("LedgerHarbour-Models/flat/beta-one-Q4.gguf", model("beta"));
  await put("LedgerHarbour-Models/flat/gamma-Q4.gguf", model("gamma"));
  await put("LedgerHarbour-Models/flat/mmproj-beta-one-F16.gguf", projector());
  const images = Object.fromEntries((await scan()).map((m) => [m.name, m.images]));
  expect(images).toEqual({ main: true, "alpha-Q4": false, "beta-one-Q4": true, "gamma-Q4": false });
  const gamma = (await scan()).find((m) => m.name === "gamma-Q4")!;
  expect(gamma.settings.roles.reader.images).toBe(false);
  expect(gamma.settings.runtime.llamaServer!.mmproj).toBeUndefined();
});

it("respects the depth and folder limits", async () => {
  await putMain();
  await put("LedgerHarbour-Models/1/2/3/deep.gguf", model("other"));
  await put("LedgerHarbour-Models/node_modules/x/hidden.gguf", model("other", {}, 8));
  expect((await scan()).map((m) => m.name)).toEqual(["main", "deep"]);
  expect((await scan({ limits: { depth: 2 } })).map((m) => m.name)).toEqual(["main"]);
  expect((await scan({ limits: { folders: 1 } })).map((m) => m.name)).toEqual(["main"]);
});

it("keeps the configured model even when its files are missing, and looks nowhere without a managed llama-server", async () => {
  await put("LedgerHarbour-Models/x/alpha-Q4.gguf", model("alpha"));
  const [main, alpha] = await scan();
  expect(main).toMatchObject({ name: "main", isDefault: true, sizeMb: 0, settings: base() });
  expect(alpha.name).toBe("alpha-Q4");
  const own = base();
  own.runtime.manage = false;
  expect(await scan({}, own)).toHaveLength(1);
});

const info = (more: Partial<GgufInfo> = {}): GgufInfo => ({
  architecture: "gemma4", name: null, type: "model", kind: "model", blockCount: 35, expertCount: 0, contextLength: 131072,
  embeddingLength: 1536, vocabSize: 262144, kvPerToken: 35 * 1024, pooling: false, vision: false, projectionDim: null, ...more,
});
it("places a dense model whole on the card, or not at all", () => {
  // Sizes of the real Gemma 4 E2B Q4_K_M and its projector.
  const memory = estimateMemory(info(), 3269, 941, 16384)!;
  expect(memory).toEqual({ contextLength: 16384, expertLayers: 0, vramBaseMb: 7253, vramPerLayerMb: 1 });
  const server = { ...base().runtime.llamaServer!, ...memory };
  expect(placeModel(9753, server, 9753)).toEqual({ device: "gpu", gpuLayers: 0 });
  expect(placeModel(9752, server, 9753)).toBeNull();
  // A dense model as large as the card is refused with an empty card.
  const large = { ...server, ...estimateMemory(info({ blockCount: 60 }), 22_000, 0, 16384)! };
  expect(placeModel(24_000, large, large.vramBaseMb + 2500)).toBeNull();
});
it("spreads the experts of a mixture over its layers", () => {
  const memory = estimateMemory(info({ expertCount: 256, blockCount: 40, embeddingLength: 2048 }), 29_600, 858, 16384)!;
  expect(memory.expertLayers).toBe(40);
  expect(memory.vramPerLayerMb).toBe(740);
  // Never below what was measured for the real one (4400 and 370).
  expect(memory.vramBaseMb).toBeGreaterThan(4700);
});
it("asks for thinking only from the architecture it was tuned on", () => {
  const role = base().roles.reader;
  expect(bodiesFor(role, true).thinkingLowBody).toEqual({ reasoning_effort: "low" });
  expect(bodiesFor(role, false)).toEqual({ extraBody: { reasoning_effort: "none" }, thinkingLowBody: { reasoning_effort: "none" } });
});
