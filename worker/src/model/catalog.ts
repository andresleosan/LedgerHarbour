// The models on this PC that the reader could use, each with the settings to
// run it. Nothing is loaded here: only folder listings and GGUF headers.
import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, isAbsolute } from "node:path";
import type { LlamaServerConfig, ManagedRuntimeConfig, RoleConfig } from "../types.ts";
import { readGguf, type GgufInfo } from "./gguf.ts";
import { expandHome } from "./llama-server.ts";

/** What makeRuntime and the model client need for one model. */
export interface ModelSettings {
  runtime: ManagedRuntimeConfig;
  roles: { reader: RoleConfig };
}
export interface CatalogModel {
  /** From the file names and sizes: the same after a restart or in another folder. Never a path. */
  id: string;
  name: string;
  source: string;
  sizeMb: number;
  images: boolean;
  isDefault: boolean;
  settings: ModelSettings;
}
export interface CatalogRoot {
  path: string;
  /** What the person sees instead of the path. */
  label: string;
}
export interface CatalogLimits {
  /** Folder levels below a root. */
  depth: number;
  folders: number;
  files: number;
}
export const DEFAULT_LIMITS: CatalogLimits = { depth: 6, folders: 5_000, files: 500 };
export const defaultRoots = (home = homedir()): CatalogRoot[] => [
  { path: join(home, "LedgerHarbour-Models"), label: "LedgerHarbour-Models" },
  { path: join(home, ".lmstudio", "models"), label: "LM Studio" },
];

const MB = 2 ** 20;
/** A reading may need 4096 tokens of answer plus the page and the instructions. */
const MIN_CONTEXT = 8192;
/** Program folders that hold thousands of entries and no models. */
const SKIP_FOLDERS = /^(\..*|node_modules|site-packages|__pycache__)$/i;
const SPLIT = /^(.+)-(\d{5})-of-(\d{5})\.gguf$/i;
/** Encoders, embedders and draft helpers: they do not write text on their own. */
const NOT_READERS = /bert|embed|encoder|rerank|eagle|draft|assistant/i;
/** Transcribers (PaddleOCR-VL, olmOCR…): they answer with the page's text, never with the JSON the reader asks for. */
const TRANSCRIBER = /ocr(?![a-z])/i;

interface ModelFile {
  name: string;
  size: number;
}
interface Folder {
  path: string;
  label: string;
  files: ModelFile[];
}
/** The parts of one model, in order. */
interface FileSet {
  parts: ModelFile[];
  /** File name without extension or part number. */
  name: string;
}

async function listFolder(path: string) {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch {
    return [];
  }
}
async function ggufFiles(path: string, names: string[]): Promise<ModelFile[]> {
  const files: ModelFile[] = [];
  for (const name of names.sort()) {
    const info = await stat(join(path, name)).catch(() => null);
    if (info?.isFile() && info.size > 0) files.push({ name, size: info.size });
  }
  return files;
}
/** Level by level, so a huge program folder never hides a model near the top. Links are not followed. */
async function findFolders(root: CatalogRoot, limits: CatalogLimits): Promise<Folder[]> {
  const found: Folder[] = [];
  let level = [resolve(root.path)];
  let folders = 0;
  let files = 0;
  for (let depth = 0; depth <= limits.depth && level.length; depth++) {
    const next: string[] = [];
    for (const path of level) {
      if (folders++ >= limits.folders || files >= limits.files) return found;
      const entries = await listFolder(path);
      const names = entries.filter((e) => e.isFile() && /\.gguf$/i.test(e.name)).map((e) => e.name);
      if (names.length) {
        const list = await ggufFiles(path, names.slice(0, limits.files - files));
        files += names.length;
        found.push({ path, label: root.label, files: list });
      }
      for (const e of entries) if (e.isDirectory() && !SKIP_FOLDERS.test(e.name)) next.push(join(path, e.name));
    }
    level = next;
  }
  return found;
}

/** Whole models only: a split one counts when all its parts are there. */
function fileSets(files: ModelFile[]): FileSet[] {
  const sets: FileSet[] = [];
  const split = new Map<string, { name: string; total: number; parts: Map<number, ModelFile> }>();
  for (const file of files) {
    const m = SPLIT.exec(file.name);
    if (!m) {
      sets.push({ parts: [file], name: file.name.replace(/\.gguf$/i, "") });
      continue;
    }
    const key = `${m[1].toLowerCase()}/${m[3]}`;
    const set = split.get(key) ?? { name: m[1], total: Number(m[3]), parts: new Map<number, ModelFile>() };
    set.parts.set(Number(m[2]), file);
    split.set(key, set);
  }
  for (const { name, total, parts } of split.values()) {
    const ordered = Array.from({ length: Math.min(total, parts.size + 1) }, (_, i) => parts.get(i + 1));
    if (total > 0 && ordered.length === total && ordered.every((p) => p !== undefined)) sets.push({ name, parts: ordered });
  }
  return sets;
}

const idOf = (parts: ModelFile[]) =>
  "m-" +
  createHash("sha256")
    .update(JSON.stringify(parts.map((p) => [p.name.toLowerCase(), p.size])))
    .digest("hex")
    .slice(0, 16);
const cleanName = (name: string) => name.replace(/\p{C}/gu, "").trim().slice(0, 80) || "modelo";
const totalMb = (files: ModelFile[]) => files.reduce((sum, f) => sum + f.size, 0) / MB;
const samePath = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

export type MemoryEstimate = Pick<LlamaServerConfig, "contextLength" | "expertLayers" | "vramBaseMb" | "vramPerLayerMb">;
/**
 * Card memory a model that was never measured should take, rounded up on
 * purpose. Null when the header does not say enough.
 *
 * Dense: everything counts as base and `expertLayers` is 0, so placeModel gives
 * the whole model or nothing (`--n-cpu-moe 0`). Mixture of experts: the base is
 * what is not experts, and a layer of experts is the file divided by the layers.
 */
export function estimateMemory(info: GgufInfo, weightsMb: number, projectorMb: number, wantedContext: number): MemoryEstimate | null {
  const { blockCount, contextLength, embeddingLength, kvPerToken } = info;
  if (!blockCount || !contextLength || !embeddingLength || kvPerToken === null) return null;
  const context = Math.min(wantedContext, contextLength);
  if (context < Math.min(MIN_CONTEXT, wantedContext)) return null;
  const vocab = info.vocabSize ?? 262_144;
  // 16-bit cache for every layer, whatever the model shares or slides.
  const cacheMb = Math.max(512, (kvPerToken * context * 2) / MB);
  // CUDA itself, one batch of 512 scores over the vocabulary, and the image encoder's work area.
  const buffersMb = 600 + (512 * vocab * 4) / MB + (projectorMb ? 600 : 0);
  const fixedMb = projectorMb * 1.05 + cacheMb + buffersMb;
  if (!info.expertCount)
    return { contextLength: context, expertLayers: 0, vramBaseMb: Math.ceil(weightsMb * 1.05 + fixedMb), vramPerLayerMb: 1 };
  const sharedMb = ((4 * blockCount * embeddingLength ** 2 + 2 * vocab * embeddingLength) * 1.1) / MB;
  return {
    contextLength: context,
    expertLayers: blockCount,
    vramBaseMb: Math.ceil(Math.min(weightsMb, Math.max(sharedMb, weightsMb * 0.15)) + fixedMb),
    vramPerLayerMb: Math.ceil(weightsMb / blockCount),
  };
}

/**
 * Request fields for a model other than the configured one.
 *
 * llama-server turns `reasoning_effort: "none"` into "thinking off" for any chat
 * template, and passes the word on only when the template lists it. Any other
 * level is not portable: a template that does not know "low" either answers 400
 * or thinks without a limit until the answer is cut off. So "low" is kept only
 * for the architecture it was tuned on; elsewhere both bodies turn thinking off.
 */
export function bodiesFor(role: RoleConfig, sameArchitecture: boolean): Pick<RoleConfig, "extraBody" | "thinkingLowBody"> {
  if (sameArchitecture) return { extraBody: role.extraBody, thinkingLowBody: role.thinkingLowBody };
  return { extraBody: { reasoning_effort: "none" }, thinkingLowBody: { reasoning_effort: "none" } };
}

function settingsFor(
  base: ModelSettings,
  info: GgufInfo,
  sameArchitecture: boolean,
  model: string,
  weightsMb: number,
  projector: { path: string; mb: number } | null,
): ModelSettings | null {
  const server = base.runtime.llamaServer!;
  const memory = estimateMemory(info, weightsMb, projector?.mb ?? 0, server.contextLength);
  if (!memory) return null;
  return {
    runtime: {
      ...base.runtime,
      // The configured minimum was measured for the configured model.
      minFreeVramMb: memory.vramBaseMb + server.vramMarginMb,
      fullGpuFreeVramMb: undefined,
      llamaServer: {
        executable: server.executable,
        libraryDirs: server.libraryDirs,
        vramMarginMb: server.vramMarginMb,
        model,
        ...(projector ? { mmproj: projector.path } : {}),
        ...memory,
      },
    },
    roles: { reader: { ...base.roles.reader, images: projector !== null, ...bodiesFor(base.roles.reader, sameArchitecture) } },
  };
}

/** The model of config.json with its settings untouched, before (or without) looking at the disk. */
export function configuredModel(base: ModelSettings): CatalogModel {
  const file = base.runtime.llamaServer ? basename(base.runtime.llamaServer.model.replaceAll("\\", "/")) : null;
  const name = file
    ? (SPLIT.exec(file)?.[1] ?? file.replace(/\.gguf$/i, ""))
    : (base.runtime.lmstudio?.modelKey ?? base.roles.reader.model);
  return {
    id: idOf([{ name: file ?? name, size: 0 }]),
    name: cleanName(name),
    source: base.runtime.engine === "lmstudio" && base.runtime.manage ? "LM Studio" : "config.json",
    sizeMb: 0,
    images: base.roles.reader.images,
    isDefault: true,
    settings: { runtime: base.runtime, roles: base.roles },
  };
}

export interface CatalogOptions {
  roots?: CatalogRoot[];
  limits?: Partial<CatalogLimits>;
  home?: string;
}
/**
 * Looks for models. The configured one is always there, first, with
 * config.json's settings as they are, even if its files cannot be read.
 */
export async function scanCatalog(base: ModelSettings, options: CatalogOptions = {}): Promise<CatalogModel[]> {
  const fallback = configuredModel(base);
  const server = base.runtime.llamaServer;
  if (!base.runtime.manage || base.runtime.engine !== "llama-server" || !server) return [fallback];
  const roots = options.roots ?? defaultRoots(options.home);
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const configured = resolve(expandHome(server.model, options.home));
  const configuredProjector = server.mmproj ? resolve(expandHome(server.mmproj, options.home)) : null;
  const inside = (root: string, path: string) => {
    const rest = relative(resolve(root), path);
    return rest !== "" && !rest.startsWith("..") && !isAbsolute(rest);
  };

  // The configured folder goes first: of two equal copies, the first one stays.
  const home = dirname(configured);
  const homeNames = (await listFolder(home)).filter((e) => e.isFile() && /\.gguf$/i.test(e.name)).map((e) => e.name);
  const folders: Folder[] = [
    {
      path: home,
      label: roots.find((r) => inside(r.path, configured))?.label ?? "config.json",
      files: await ggufFiles(home, homeNames.slice(0, limits.files)),
    },
  ];
  for (const root of roots)
    for (const folder of await findFolders(root, limits)) if (!samePath(folder.path, home)) folders.push(folder);

  let main = fallback;
  let mainArchitecture: string | null = null;
  const others = new Map<string, CatalogModel>();
  for (const folder of folders) {
    const models: { set: FileSet; info: GgufInfo }[] = [];
    const projectors: { file: ModelFile; info: GgufInfo }[] = [];
    for (const set of fileSets(folder.files)) {
      const isConfigured = set.parts.some((p) => samePath(join(folder.path, p.name), configured));
      if (isConfigured) {
        const projector = folder.files.find((f) => configuredProjector && samePath(join(folder.path, f.name), configuredProjector));
        main = {
          ...fallback,
          id: idOf(set.parts),
          source: folder.label,
          sizeMb: Math.round(totalMb(projector && fallback.images ? [...set.parts, projector] : set.parts)),
        };
      }
      let info: GgufInfo;
      try {
        info = await readGguf(join(folder.path, set.parts[0].name));
      } catch {
        continue; // Not readable: the engine would not load it either.
      }
      if (isConfigured) mainArchitecture = info.architecture;
      else if (info.kind === "projector" && info.vision && set.parts.length === 1) projectors.push({ file: set.parts[0], info });
      else if (
        info.kind === "model" &&
        (info.type === null || info.type === "model") &&
        !info.pooling &&
        !NOT_READERS.test(info.architecture) &&
        ![info.architecture, info.name ?? "", set.name].some((name) => TRANSCRIBER.test(name))
      )
        models.push({ set, info });
    }
    for (const { set, info } of models) {
      const id = idOf(set.parts);
      if (id === main.id) continue;
      const projector = pickProjector(set.name, info, projectors, models.length === 1);
      const known = others.get(id);
      if (known && (known.images || !projector)) continue;
      const weightsMb = totalMb(set.parts);
      const settings = settingsFor(
        base,
        info,
        info.architecture === mainArchitecture,
        join(folder.path, set.parts[0].name),
        weightsMb,
        projector ? { path: join(folder.path, projector.name), mb: totalMb([projector]) } : null,
      );
      if (!settings) continue;
      others.set(id, {
        id,
        name: cleanName(set.name),
        source: folder.label,
        sizeMb: Math.round(weightsMb + (projector ? totalMb([projector]) : 0)),
        images: projector !== null,
        isDefault: false,
        settings,
      });
    }
  }
  return [main, ...[...others.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))];
}

/**
 * The projector made for this model: same embedding size and, among several, the
 * most similar name. In a folder with several models the names must also agree:
 * another model's projector would load and then misread every page.
 */
function pickProjector(name: string, info: GgufInfo, all: { file: ModelFile; info: GgufInfo }[], alone: boolean): ModelFile | null {
  const alike = (file: string) => {
    const a = name.toLowerCase();
    const b = file.toLowerCase().replace(/^mmproj[-_.]?/, "");
    let n = 0;
    while (n < a.length && a[n] === b[n]) n++;
    return n;
  };
  const fits = all.filter(
    (p) => (p.info.projectionDim === null || p.info.projectionDim === info.embeddingLength) && (alone || alike(p.file.name) >= 4),
  );
  fits.sort((a, b) => alike(b.file.name) - alike(a.file.name) || a.file.name.localeCompare(b.file.name));
  return fits[0]?.file ?? null;
}
