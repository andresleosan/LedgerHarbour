// Which program wrote a record. Everything here is best effort: a missing piece is null, never an error.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WORKER_CONTRACT_VERSION } from "../contract.ts";
import type { ReaderIdentity } from "./record.ts";

function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch {
    return null;
  }
}
const read = (path: string) => readFileSync(path, "utf8").trim();

/** Commit of the checkout `folder` is in, read from its files: git itself may not be installed. */
function commitOf(folder: string): string | null {
  for (let at = folder; ; at = dirname(at)) {
    const dot = join(at, ".git");
    const found = attempt(() => statSync(dot));
    if (found) {
      const git = found.isDirectory() ? dot : resolve(at, read(dot).replace(/^gitdir:\s*/, ""));
      const head = read(join(git, "HEAD"));
      const ref = /^ref: (refs\/\S+)$/.exec(head)?.[1];
      if (!ref) return head;
      const common = resolve(git, attempt(() => read(join(git, "commondir"))) ?? ".");
      const loose = attempt(() => read(join(git, ref))) ?? attempt(() => read(join(common, ref)));
      return loose ?? read(join(common, "packed-refs")).split("\n").find((line) => line.endsWith(" " + ref))?.split(" ")[0] ?? null;
    }
    if (dirname(at) === at) return null;
  }
}

export function readerIdentity(program = fileURLToPath(import.meta.url)): ReaderIdentity {
  const folder = dirname(program);
  const version = [".", "..", "../.."]
    .map((up) => attempt(() => JSON.parse(read(join(folder, up, "package.json"))) as { name?: string; version?: string }))
    .find((pack) => pack?.name === "lh-reader")?.version;
  const commit = attempt(() => commitOf(folder));
  return {
    version: version ?? "0",
    commit: commit && /^[0-9a-f]{40,64}$/.test(commit) ? commit : null,
    // Only the built program is one file; run from its sources, the commit is what identifies it.
    program: program.endsWith(".mjs") ? attempt(() => createHash("sha256").update(readFileSync(program)).digest("hex")) : null,
    contract: WORKER_CONTRACT_VERSION,
  };
}
