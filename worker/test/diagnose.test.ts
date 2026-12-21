import { createHash } from "node:crypto";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { diagnose, formatDiagnosis, type DiagnoseDeps } from "../src/diagnose.ts";
import { LlmError } from "../src/types.ts";

const ROOT = join("C:", "Users", "someone-private", "LedgerHarbour-Models");
const weights = Buffer.from("invented weights ".repeat(1000));
const readme = Buffer.from("# invented readme\n");
const gitSha1 = (b: Buffer) =>
  createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function deps(files: Record<string, Buffer>, overrides: Partial<DiagnoseDeps> = {}): DiagnoseDeps {
  const manifest = [
    ["Fict/Model-One", "c0", { rfilename: "w.gguf", size: weights.length, lfs: { sha256: sha256(weights) } }],
    ["Fict/Model-One", "c0", { rfilename: "README.md", size: readme.length, blobId: gitSha1(readme) }],
    ["Fict/Model-Two", "c1", { rfilename: "sub/model.safetensors", size: weights.length, lfs: { sha256: sha256(weights) } }],
  ];
  const all: Record<string, Buffer> = { [join(ROOT, "manifest.json")]: Buffer.from(JSON.stringify(manifest)), ...files };
  let t = 1000;
  return {
    modelsDir: ROOT,
    readText: async (p) => {
      if (!all[p]) throw new Error("ENOENT");
      return all[p].toString("utf8");
    },
    size: async (p) => all[p]?.length ?? null,
    async *chunks(p) {
      const b = all[p];
      for (let i = 0; i < b.length; i += 999) yield b.subarray(i, i + 999);
    },
    run: async (program) =>
      program === "nvidia-smi" ? "Invented GPU 24G, 24564, 9000\n" : '{"version":"0a1b2c3"}',
    memory: () => ({ totalBytes: 128 * 1048576 * 1024, freeBytes: 64 * 1048576 * 1024 }),
    nodeVersion: "v24.0.0",
    now: () => (t += 50),
    ...overrides,
  };
}
const one = join(ROOT, "Model-One");
const two = join(ROOT, "Model-Two");

it("reports download, load and inference as three separate states", async () => {
  const checkLoad = vi.fn(async () => {});
  const report = await diagnose(
    deps({ [join(one, "w.gguf")]: weights, [join(one, "README.md")]: readme, [join(two, "sub", "model.safetensors")]: weights }, { checkLoad }),
  );
  expect(report.manifest).toBe("ok");
  expect(report.models.map((m) => [m.id, m.download, m.hashed, m.load, m.inference])).toEqual([
    ["Fict/Model-One", "ok", 2, "not_checked", "not_checked"],
    ["Fict/Model-Two", "ok", 1, "not_checked", "not_checked"],
  ]);
  expect(checkLoad).not.toHaveBeenCalled();
  expect(report.gpu).toEqual({ name: "Invented GPU 24G", totalMb: 24564, freeMb: 9000 });
  expect(report.ram).toEqual({ totalMb: 131072, freeMb: 65536 });
  expect(report.engine.version).toBe("0a1b2c3");
  expect(report.node).toBe("v24.0.0");
});

it("a present file with the wrong hash is not downloaded, and paths stay relative", async () => {
  const tampered = Buffer.from(weights);
  tampered[10] ^= 1;
  const report = await diagnose(
    deps({ [join(one, "w.gguf")]: tampered, [join(one, "README.md")]: readme }),
  );
  const [first, second] = report.models;
  expect(first.download).toBe("corrupt");
  expect(first.problems).toEqual([{ file: "Model-One/w.gguf", problem: "hash_mismatch" }]);
  expect(second.download).toBe("missing");
  expect(second.problems).toEqual([{ file: "Model-Two/sub/model.safetensors", problem: "missing" }]);
  const text = formatDiagnosis(report);
  expect(text).toContain("Descargado: huella distinta");
  expect(text).toContain("Model-One/w.gguf: huella distinta");
  expect(text).not.toContain("someone-private");
  expect(JSON.stringify(report)).not.toContain("someone-private");
});

it("loads and infers only when asked, and only on verified weights", async () => {
  const checkLoad = vi.fn(async (id: string) => {
    if (id === "Fict/Model-Two") throw new LlmError("model_unavailable");
  });
  const checkInference = vi.fn(async () => {});
  const report = await diagnose(
    deps(
      { [join(one, "w.gguf")]: weights, [join(one, "README.md")]: readme, [join(two, "sub", "model.safetensors")]: weights },
      { checkLoad, checkInference },
    ),
    { load: true, inference: true },
  );
  expect(report.models.map((m) => [m.load, m.inference, m.detail])).toEqual([
    ["ok", "ok", null],
    ["failed", "not_checked", "model_unavailable"],
  ]);
  expect(checkInference).toHaveBeenCalledTimes(1);
  const missing = await diagnose(deps({}, { checkLoad }), { load: true });
  expect(missing.models.every((m) => m.load === "not_checked")).toBe(true);
});

it("skipping hashes never claims a verified download, and reads an older banner", async () => {
  const report = await diagnose(
    deps(
      { [join(one, "w.gguf")]: weights, [join(one, "README.md")]: readme },
      { run: async (p) => (p === "lms" ? "\x1b[38;5;46mbanner\x1b[0m\nCLI commit: 07b7252\n" : "x") },
    ),
    { sizeOnly: true, only: ["Fict/Model-One"] },
  );
  expect(report.models.map((m) => [m.download, m.hashed])).toEqual([["unverified", 0]]);
  expect(formatDiagnosis(report)).toContain("Descargado: tamaño correcto, huellas sin comprobar");
  expect(report.engine.version).toBe("07b7252");
  expect(report.gpu).toBeNull();
});

it("works without a GPU, engine or manifest", async () => {
  const report = await diagnose(
    deps({}, {
      readText: async () => {
        throw new Error("ENOENT");
      },
      run: async () => {
        throw new Error("not found");
      },
    }),
  );
  expect(report.manifest).toBe("missing");
  expect(report.models).toEqual([]);
  expect(report.gpu).toBeNull();
  expect(report.engine.version).toBeNull();
  const text = formatDiagnosis(report);
  expect(text).toContain("Inventario de modelos: no encontrado");
  expect(text).toContain("Tarjeta gráfica: no detectada");
  expect(text).toContain("Motor (LM Studio, lms): no encontrado");
});

it("rejects a manifest that escapes the models folder", async () => {
  const bad = JSON.stringify([["Fict/X", "c", { rfilename: "../../secret", size: 1 }]]);
  const report = await diagnose(deps({}, { readText: async () => bad }));
  expect(report.manifest).toBe("invalid");
  expect(report.models).toEqual([]);
});
