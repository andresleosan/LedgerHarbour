import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { GgufError, readGguf } from "../src/model/gguf.ts";

// ---- builds small GGUF headers
type Entry =
  | [key: string, type: "string", value: string]
  | [key: string, type: "u32" | "f32", value: number]
  | [key: string, type: "bool", value: boolean]
  | [key: string, type: "u32s" | "f32s", value: number[]]
  | [key: string, type: "strings", value: string[]]
  | [key: string, type: "raw", value: { type: number; bytes: Buffer }];

const u32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v);
  return b;
};
const f32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return b;
};
const u64 = (v: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
};
const text = (v: string) => Buffer.concat([u64(Buffer.byteLength(v)), Buffer.from(v)]);
const array = (type: number, items: Buffer[]) => Buffer.concat([u32(9), u32(type), u64(items.length), ...items]);

function value([, type, v]: Entry): Buffer {
  switch (type) {
    case "string": return Buffer.concat([u32(8), text(v)]);
    case "u32": return Buffer.concat([u32(4), u32(v)]);
    case "f32": return Buffer.concat([u32(6), f32(v)]);
    case "bool": return Buffer.concat([u32(7), Buffer.from([v ? 1 : 0])]);
    case "u32s": return array(4, v.map(u32));
    case "f32s": return array(6, v.map(f32));
    case "strings": return array(8, v.map(text));
    case "raw": return Buffer.concat([u32(v.type), v.bytes]);
  }
}
function gguf(entries: Entry[]): Buffer {
  return Buffer.concat([
    Buffer.from("GGUF"), u32(3), u64(0), u64(entries.length),
    ...entries.flatMap((e) => [text(e[0]), value(e)]),
  ]);
}
// ----

let dir: string;
beforeAll(async () => void (dir = await mkdtemp(join(tmpdir(), "lh-gguf-"))));
afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
let n = 0;
async function read(bytes: Buffer) {
  const path = join(dir, `${n++}.gguf`);
  await writeFile(path, bytes);
  return readGguf(path);
}
const model: Entry[] = [
  ["general.architecture", "string", "synth"],
  ["general.type", "string", "model"],
  ["general.name", "string", "Synthetic 1B"],
  ["synth.block_count", "u32", 11],
  ["synth.nextn_predict_layers", "u32", 1],
  ["synth.context_length", "u32", 32768],
  ["synth.embedding_length", "u32", 1024],
  ["synth.attention.head_count", "u32", 8],
  ["synth.attention.head_count_kv", "u32", 2],
  ["synth.expert_count", "u32", 64],
];

it("reads what describes a model, and stops at its vocabulary", async () => {
  const info = await read(
    gguf([...model, ["tokenizer.ggml.tokens", "strings", ["a", "b", "c"]], ["synth.pooling_type", "u32", 3]]),
  );
  expect(info).toEqual({
    architecture: "synth",
    name: "Synthetic 1B",
    type: "model",
    kind: "model",
    blockCount: 10,
    expertCount: 64,
    contextLength: 32768,
    embeddingLength: 1024,
    vocabSize: 3,
    // 11 layers × 2 heads × (128 + 128)
    kvPerToken: 5632,
    pooling: false,
    vision: false,
    projectionDim: null,
  });
});

it("walks past long texts, big arrays and a vocabulary written first", async () => {
  const info = await read(
    gguf([
      ["tokenizer.ggml.tokens", "strings", Array.from({ length: 5000 }, (_, i) => "word" + i)],
      ["tokenizer.ggml.scores", "f32s", Array.from({ length: 50_000 }, () => 0)],
      ["tokenizer.chat_template", "string", "x".repeat(200_000)],
      ...model.filter(([k]) => k !== "synth.attention.head_count_kv"),
      ["synth.attention.head_count_kv", "u32s", [2, 0, 1]],
    ]),
  );
  expect(info.vocabSize).toBe(5000);
  expect(info.kvPerToken).toBe(3 * 256);
});

it("tells projectors and adapters from models", async () => {
  const projector = await read(
    gguf([
      ["general.architecture", "string", "clip"],
      ["clip.has_vision_encoder", "bool", true],
      ["clip.vision.projection_dim", "u32", 1024],
    ]),
  );
  expect(projector).toMatchObject({ kind: "projector", vision: true, projectionDim: 1024 });
  const lora = await read(gguf([["general.architecture", "string", "synth"], ["adapter.type", "string", "lora"]]));
  expect(lora.kind).toBe("adapter");
  expect((await read(gguf([...model, ["synth.pooling_type", "u32", 1]]))).pooling).toBe(true);
});

it("refuses malformed files", async () => {
  const good = gguf(model);
  const patched = (offset: number, value: bigint) => {
    const copy = Buffer.from(good);
    copy.writeBigUInt64LE(value, offset);
    return copy;
  };
  const wrongVersion = Buffer.from(good);
  wrongVersion.writeUInt32LE(99, 4);
  const bad: Record<string, Buffer> = {
    empty: Buffer.alloc(0),
    "other file": Buffer.from("MZ this is not a model at all, just some text"),
    "unknown version": wrongVersion,
    "cut short": good.subarray(0, good.length - 60),
    "too many tensors": patched(8, 2n ** 60n),
    "too many entries": patched(16, 2n ** 40n),
    "endless key": patched(24, 2n ** 63n),
    "no architecture": gguf([["general.name", "string", "x"]]),
    "repeated key": gguf([...model, model[0]]),
    "text where a number goes": gguf([["general.architecture", "string", "a"], ["a.block_count", "string", "x"]]),
    "negative number": gguf([["general.architecture", "string", "a"], ["a.block_count", "f32", -4]]),
    "unknown type": gguf([["general.architecture", "raw", { type: 77, bytes: Buffer.alloc(8) }]]),
    "array longer than the file": gguf([["a", "raw", { type: 9, bytes: Buffer.from([4, 0, 0, 0, 0, 0, 16, 0, 0, 0, 0, 0]) }]]),
    "array of arrays": gguf([["a", "raw", { type: 9, bytes: Buffer.from([9, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]) }]]),
  };
  for (const [what, bytes] of Object.entries(bad)) await expect(read(bytes), what).rejects.toBeInstanceOf(GgufError);
});
