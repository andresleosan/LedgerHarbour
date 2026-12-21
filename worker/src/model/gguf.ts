// Reads the few facts the reader needs from the header of a GGUF file: what it
// is and how much memory it will take. The file is untrusted input: every count
// and length is capped and checked against the file's size, big arrays are
// skipped without loading them, and nothing past the header is read.
import { open, type FileHandle } from "node:fs/promises";

export class GgufError extends Error {
  readonly name = "GgufError";
}
export interface GgufInfo {
  architecture: string;
  /** general.name, or null when absent (or written after the tokenizer, which is not read). */
  name: string | null;
  /** general.type: "model", "adapter", "mmproj"… Old files do not say. */
  type: string | null;
  kind: "model" | "projector" | "adapter";
  /** Blocks the engine runs: the extra prediction (MTP) blocks are not counted. */
  blockCount: number | null;
  /** 0 for a dense model. */
  expertCount: number;
  contextLength: number | null;
  embeddingLength: number | null;
  vocabSize: number | null;
  /** Numbers kept per token of context by all attention layers together; null when unknown. Upper bound. */
  kvPerToken: number | null;
  /** Makes embeddings or scores instead of text. */
  pooling: boolean;
  /** Projector only: reads images, and the embedding size of the model it belongs to. */
  vision: boolean;
  projectionDim: number | null;
}

const CHUNK = 64 * 1024;
/** Longest header walked. A 250,000-word tokenizer takes about 16 MB. */
const MAX_HEADER_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 4096;
const MAX_TENSORS = 1_000_000;
const MAX_KEY_BYTES = 1024;
const MAX_ARRAY = 4_000_000;
/** Longer texts and arrays are skipped, not kept. */
const MAX_TEXT_BYTES = 1024;
const MAX_KEPT_ARRAY = 1024;

const STRING = 8;
const ARRAY = 9;
const SIZES: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
type Scalar = string | number | boolean;

/** Forward-only reader over the file, a small block at a time. */
class Cursor {
  private block = Buffer.alloc(0);
  private start = 0;
  private at = 0;
  constructor(
    private readonly file: FileHandle,
    private readonly end: number,
  ) {}
  private check(bytes: number) {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || this.at + bytes > this.end) throw new GgufError("header out of bounds");
  }
  async take(bytes: number): Promise<Buffer> {
    this.check(bytes);
    if (this.at < this.start || this.at + bytes > this.start + this.block.length) {
      const size = Math.min(Math.max(CHUNK, bytes), this.end - this.at);
      const block = Buffer.alloc(size);
      let got = 0;
      while (got < size) {
        const { bytesRead } = await this.file.read(block, got, size - got, this.at + got);
        if (!bytesRead) throw new GgufError("file cut short");
        got += bytesRead;
      }
      this.block = block;
      this.start = this.at;
    }
    const from = this.at - this.start;
    this.at += bytes;
    return this.block.subarray(from, from + bytes);
  }
  skip(bytes: number) {
    this.check(bytes);
    this.at += bytes;
  }
  async u32() {
    return (await this.take(4)).readUInt32LE();
  }
  async count(max: number) {
    const value = (await this.take(8)).readBigUInt64LE();
    if (value > BigInt(max)) throw new GgufError("count over the limit");
    return Number(value);
  }
}

async function scalar(c: Cursor, type: number): Promise<number | boolean> {
  const b = await c.take(SIZES[type]);
  switch (type) {
    case 0: return b.readUInt8();
    case 1: return b.readInt8();
    case 2: return b.readUInt16LE();
    case 3: return b.readInt16LE();
    case 4: return b.readUInt32LE();
    case 5: return b.readInt32LE();
    case 6: return b.readFloatLE();
    case 7: return b.readUInt8() !== 0;
    case 10: return Number(b.readBigUInt64LE());
    case 11: return Number(b.readBigInt64LE());
    default: return b.readDoubleLE();
  }
}

async function text(c: Cursor): Promise<string | null> {
  const length = await c.count(MAX_HEADER_BYTES);
  if (length > MAX_TEXT_BYTES) {
    c.skip(length);
    return null;
  }
  return (await c.take(length)).toString("utf8");
}

/** Reads the header. Throws GgufError when the file is not a well-formed GGUF header. */
export async function readGguf(path: string): Promise<GgufInfo> {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const c = new Cursor(file, Math.min(size, MAX_HEADER_BYTES));
    if ((await c.take(4)).toString("latin1") !== "GGUF") throw new GgufError("not a GGUF file");
    const version = await c.u32();
    if (version !== 2 && version !== 3) throw new GgufError("unknown GGUF version");
    await c.count(MAX_TENSORS);
    const entries = await c.count(MAX_ENTRIES);
    const values = new Map<string, Scalar>();
    const arrays = new Map<string, number[]>();
    let vocab: number | null = null;
    for (let i = 0; i < entries; i++) {
      const keyLength = await c.count(MAX_KEY_BYTES);
      const key = (await c.take(keyLength)).toString("utf8");
      if (!key || values.has(key) || arrays.has(key)) throw new GgufError("bad key");
      const type = await c.u32();
      if (type === STRING) {
        const value = await text(c);
        if (value !== null) values.set(key, value);
      } else if (type === ARRAY) {
        const item = await c.u32();
        const length = await c.count(MAX_ARRAY);
        if (key === "tokenizer.ggml.tokens") {
          vocab = length;
          // What describes the model is written before its vocabulary: the
          // megabytes of words that follow are not worth walking.
          const arch = values.get("general.architecture");
          if (typeof arch === "string" && values.has(arch + ".block_count")) break;
        }
        if (item === STRING) {
          for (let n = 0; n < length; n++) c.skip(await c.count(MAX_HEADER_BYTES));
        } else if (!(item in SIZES)) throw new GgufError("bad array");
        else if (length > MAX_KEPT_ARRAY) c.skip(length * SIZES[item]);
        else {
          const list: number[] = [];
          for (let n = 0; n < length; n++) list.push(Number(await scalar(c, item)));
          arrays.set(key, list);
        }
      } else if (type in SIZES) values.set(key, await scalar(c, type));
      else throw new GgufError("bad value type");
    }
    return describe(values, arrays, vocab);
  } finally {
    await file.close();
  }
}

function describe(values: Map<string, Scalar>, arrays: Map<string, number[]>, vocab: number | null): GgufInfo {
  const string = (key: string) => {
    const v = values.get(key);
    return typeof v === "string" && v ? v : null;
  };
  const architecture = string("general.architecture");
  if (!architecture) throw new GgufError("no architecture");
  /** Whole, not negative, and small enough to be believed. */
  const whole = (key: string) => {
    const v = values.get(key);
    if (v === undefined) return null;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 2 ** 31) throw new GgufError("bad number");
    return v;
  };
  const own = (key: string) => whole(`${architecture}.${key}`);
  const type = string("general.type");
  const adapter = type === "adapter" || values.has("adapter.type");
  const projector = !adapter && (type === "mmproj" || architecture === "clip");
  const allBlocks = own("block_count");
  const extra = own("nextn_predict_layers") ?? 0;
  const blockCount = allBlocks === null ? null : allBlocks > extra ? allBlocks - extra : allBlocks;
  const embeddingLength = own("embedding_length");

  let kvPerToken: number | null = null;
  const headList = arrays.get(architecture + ".attention.head_count");
  const heads = headList ? Math.max(0, ...headList) : own("attention.head_count");
  const kvList = arrays.get(architecture + ".attention.head_count_kv");
  const kvHeads = kvList ? null : (own("attention.head_count_kv") ?? heads);
  if (allBlocks !== null && embeddingLength !== null && heads !== null) {
    const perHead = heads ? Math.ceil(embeddingLength / heads) : 0;
    const width = (own("attention.key_length") ?? perHead) + (own("attention.value_length") ?? perHead);
    // Layers that share, slide or do without a cache are counted in full.
    const total = kvList ? kvList.reduce((a, b) => a + Math.max(0, b), 0) : (kvHeads ?? 0) * allBlocks;
    kvPerToken = total * width;
  }
  return {
    architecture,
    name: string("general.name"),
    type,
    kind: adapter ? "adapter" : projector ? "projector" : "model",
    blockCount,
    expertCount: own("expert_count") ?? 0,
    contextLength: own("context_length"),
    embeddingLength,
    vocabSize: vocab ?? own("vocab_size"),
    kvPerToken,
    pooling: (own("pooling_type") ?? 0) !== 0,
    vision: projector && values.get("clip.has_vision_encoder") === true,
    projectionDim: projector ? whole("clip.vision.projection_dim") : null,
  };
}
