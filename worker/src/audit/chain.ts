// Reads the history's files and checks that nothing was changed, removed or moved. Only reads: any command may use it.
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import { nodeEgressFs } from "../egress/fs.ts";
import { canonical, hashOf, parseRecord, sha256, type AuditRecord } from "./record.ts";

/** Folder inside dataDir: the reader's lock is there too, so only one process ever writes in it. */
export const AUDIT_DIR = "auditoria";
/** Number and hash of the last record: tells when the end of the history was cut off. */
export const HEAD_FILE = "ultimo.json";
const FILE = /^auditoria-(\d{4})\.jsonl$/;
export const fileOfYear = (year: number) => `auditoria-${year}.jsonl`;

export interface ChainLine {
  file: string;
  /** From 1. */
  line: number;
  text: string;
  /** Its own hash is right. */
  link: { seq: number; hash: string; prev: string | null } | null;
  /** Null for a line that is not a record this version knows. */
  record: AuditRecord | null;
}
export interface Chain {
  lines: ChainLine[];
  /** The last file ends in a whole line. */
  closed: boolean;
  head: { seq: number; hash: string } | null;
}

function parseLine(text: string): Pick<ChainLine, "link" | "record"> {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    const { seq, hash, prev } = value;
    // Written again exactly the same: a repeated key or a space cannot hide a change.
    if (typeof seq !== "number" || typeof hash !== "string" || canonical(value) !== text || hashOf(value) !== hash) throw new Error("changed");
    return { link: { seq, hash, prev: typeof prev === "string" ? prev : null }, record: parseRecord(value) };
  } catch {
    return { link: null, record: null };
  }
}

export async function readHead(dir: string): Promise<Chain["head"]> {
  try {
    const { seq, hash } = JSON.parse(await fsp.readFile(join(dir, HEAD_FILE), "utf8")) as Record<string, unknown>;
    return typeof seq === "number" && typeof hash === "string" ? { seq, hash } : null;
  } catch {
    return null;
  }
}

export async function readChain(dir: string): Promise<Chain> {
  // Before the files: a record written meanwhile is then only newer than the mark.
  const head = await readHead(dir);
  const lines: ChainLine[] = [];
  let closed = true;
  for (const file of (await nodeEgressFs.readdir(dir)).filter((name) => FILE.test(name)).sort()) {
    const text = await fsp.readFile(join(dir, file), "utf8");
    if (text) closed = text.endsWith("\n");
    text.split("\n").forEach((line, i) => {
      if (line) lines.push({ file, line: i + 1, text: line, ...parseLine(line) });
    });
  }
  return { lines, closed, head };
}

export type ChainProblemCode = "changed" | "missing" | "moved" | "broken_link" | "unknown_format" | "cut_end";
export interface ChainProblem {
  code: ChainProblemCode;
  file: string | null;
  line: number | null;
  /** How many records are missing, when it is known. */
  count?: number;
}
export type ChainNotice = "torn" | "no_head";
export interface ChainCheck {
  problems: ChainProblem[];
  notices: { code: ChainNotice; file: string | null; line: number | null }[];
}

export function checkChain({ lines, closed, head }: Chain): ChainCheck {
  const out: ChainCheck = { problems: [], notices: [] };
  let last: ChainLine["link"] = null;
  /** Lines since the last good one whose content can no longer be trusted. */
  let changed = 0;
  lines.forEach((item, i) => {
    const at = { file: item.file, line: item.line };
    if (!item.link) {
      const next = lines[i + 1]?.record?.body;
      const cut = next ? next.type === "recovered" && next.problem === "torn" && next.lost === sha256(item.text) : i === lines.length - 1 && !closed;
      if (cut) out.notices.push({ code: "torn", ...at });
      else {
        out.problems.push({ code: "changed", ...at });
        changed++;
      }
      return;
    }
    const { seq, prev } = item.link;
    const expected: number = (last?.seq ?? 0) + 1;
    if (last && seq <= last.seq) out.problems.push({ code: "moved", ...at });
    else if (seq > expected + changed) out.problems.push({ code: "missing", ...at, count: seq - expected - changed });
    // Right after a changed line the link is broken by it, and it was already said.
    else if (prev !== (last?.hash ?? null) && !(changed && seq > expected)) out.problems.push({ code: "broken_link", ...at });
    if (!item.record) out.problems.push({ code: "unknown_format", ...at });
    else if (item.record.body.type === "recovered" && item.record.body.problem === "head_mismatch") out.problems.push({ code: "cut_end", ...at });
    last = item.link;
    changed = 0;
  });
  const end = last as ChainLine["link"];
  if (head) {
    if (head.seq > (end?.seq ?? 0)) {
      // A changed last line was already reported as such.
      const count = head.seq - (end?.seq ?? 0) - changed;
      if (count > 0) out.problems.push({ code: "missing", file: null, line: null, count });
    } else if (!lines.some((item) => item.link?.seq === head.seq && item.link.hash === head.hash))
      out.problems.push({ code: "cut_end", file: null, line: null });
  } else if (lines.length) out.notices.push({ code: "no_head", file: null, line: null });
  return out;
}
