// The whole check: the chain, and the history against the egress ledger, both ways.
import { createEgressLedger } from "../egress/ledger.ts";
import { checkChain, readChain, type ChainCheck } from "./chain.ts";
import type { AuditRecord } from "./record.ts";

/** A packet left so recently that its record may still be on its way. */
const PENDING_MS = 60_000;

export type LedgerProblemCode =
  /** A line of the ledger is damaged or was changed. */
  | "ledger_damaged"
  /** It left, and the history does not say so. */
  | "packet_without_record"
  /** The history says it left, and the ledger does not have it. */
  | "record_without_packet"
  /** A job names a packet the ledger does not have, or with another hash. */
  | "job_packet_unknown";
export interface AuditCheck extends ChainCheck {
  ok: boolean;
  records: number;
  first: string | null;
  last: string | null;
  ledger: {
    packets: number;
    /** Left before this history existed. */
    before: number;
    /** Not written down yet: the reader does it when it next runs. */
    pending: number;
    problems: { code: LedgerProblemCode; packet: string | null; line: number | null }[];
  };
}
export const packetKey = (id: string, reason: string) => id + " " + (reason === "withdrawn_local" ? "withdrawn" : "left");

export async function loadAudit(dir: string, stateDir: string): Promise<{ records: AuditRecord[]; check: AuditCheck }> {
  // The history first: a packet that leaves meanwhile is then only "pending".
  const chain = await readChain(dir);
  const entries = await createEgressLedger(stateDir).list();
  const records = chain.lines.flatMap((item) => item.record ?? []);
  const { problems, notices } = checkChain(chain);
  const ledger: AuditCheck["ledger"] = { packets: 0, before: 0, pending: 0, problems: [] };
  const first = records[0]?.at ?? null;
  const last = records.at(-1)?.at ?? null;
  const recorded = new Map<string, string>();
  for (const { body } of records) if (body.type === "packet") recorded.set(packetKey(body.packetId, body.reason), body.sha256);
  const left = new Map<string, string>();
  for (const entry of entries) {
    if ("damaged" in entry) {
      ledger.problems.push({ code: "ledger_damaged", packet: null, line: entry.line });
      continue;
    }
    const key = packetKey(entry.id, entry.reason);
    left.set(key, entry.sha256);
    if (entry.reason !== "withdrawn_local") ledger.packets++;
    if (recorded.get(key) === entry.sha256) continue;
    if (first === null || Date.parse(entry.at) < Date.parse(first)) ledger.before++;
    else if (Date.parse(entry.at) > Date.parse(last!) - PENDING_MS) ledger.pending++;
    else ledger.problems.push({ code: "packet_without_record", packet: entry.id, line: null });
  }
  for (const [key, hash] of recorded)
    if (left.get(key) !== hash) ledger.problems.push({ code: "record_without_packet", packet: key.split(" ")[0]!, line: null });
  const cited = new Set<string>();
  for (const { body } of records)
    if (body.type === "job")
      for (const { id, sha256 } of body.steps.flatMap((step) => step.packets ?? []))
        if (left.get(packetKey(id, "document")) !== sha256 && !cited.has(id)) {
          cited.add(id);
          ledger.problems.push({ code: "job_packet_unknown", packet: id, line: null });
        }
  return {
    records,
    check: { ok: !problems.length && !ledger.problems.length, records: records.length, first, last, problems, notices, ledger },
  };
}
