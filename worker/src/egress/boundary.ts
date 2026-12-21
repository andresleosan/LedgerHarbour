import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { join } from "node:path";
import type { LineProposalInput, PrivacyMode } from "../contract.ts";
import type { Logger } from "../types.ts";
import type { EgressConfig } from "./config.ts";
import { createFolderTransport, type EgressTransport } from "./folder-transport.ts";
import { nodeEgressFs, type EgressFs } from "./fs.ts";
import { ANSWER_FILE, checkAnswer, type AnswerRejection } from "./inbox.ts";
import { createEgressLedger, sha256 } from "./ledger.ts";
import { directionOf, maskDescription } from "./mask.ts";
import {
  EXCHANGE_VERSION,
  QUERY_INSTRUCTIONS,
  QUERY_SCHEMA,
  queryPacketSchema,
  queryRecordSchema,
  type QueryPacket,
  type QueryRecord,
} from "./packet.ts";

// La única puerta por la que algo puede salir del PC.
// Orden fijo: doble llave → enmascarar → validar contra el esquema → registrar → entregar.

export type ExchangeOption = LineProposalInput["options"][number];
export interface ExchangeRow {
  description: string;
  amountPence: number;
}
export type LookupResult =
  | { status: "blocked" }
  | { status: "unsendable" }
  | { status: "miss" }
  | { status: "pending" }
  | { status: "answered"; option: ExchangeOption | null };
export type EnqueueResult = { status: "blocked" | "unsendable" | "pending" };

export interface EgressBoundary {
  /** Doble llave: la configuración local del lector Y la petición del trabajo. */
  allows(privacy: PrivacyMode): boolean;
  /** Respuesta externa ya recibida (caché) o consulta en curso para esta fila. */
  lookup(privacy: PrivacyMode, row: ExchangeRow, options: ExchangeOption[]): Promise<LookupResult>;
  /** Encola la consulta enmascarada (en pending/ si hay que aprobarla, si no la entrega). */
  enqueue(privacy: PrivacyMode, row: ExchangeRow, options: ExchangeOption[]): Promise<EnqueueResult>;
  /** Recoge y valida respuestas de inbox/ y retira consultas caducadas. */
  collect(): Promise<{ accepted: number; rejected: AnswerRejection[]; expired: number }>;
  /** Vista previa: paquetes exactos que esperan aprobación. */
  listPending(): Promise<QueryPacket[]>;
  /** Cuántas consultas esperan aprobación y cuántas salieron sin respuesta aún. Sin contenido. */
  counts(): Promise<{ awaitingApproval: number; sent: number }>;
  approve(id: string): Promise<void>;
  reject(id: string): Promise<void>;
  listEgress(): ReturnType<ReturnType<typeof createEgressLedger>["list"]>;
}

export interface BoundaryDeps {
  fs?: EgressFs;
  /** Solo se llama con las dos llaves en híbrido. */
  createTransport?: (exchangeDir: string, fs: EgressFs) => EgressTransport;
  now?: () => Date;
  logger?: Logger;
}

const GENERIC_LABELS: Partial<Record<ExchangeOption["kind"], string>> = {
  owner_in: "Money received from the owner",
  owner_out: "Money paid to the owner",
  loan: "Loan",
  transfer: "Transfer between the business's own accounts",
};

interface Outgoing {
  text: string;
  direction: "in" | "out";
  options: { kind: ExchangeOption["kind"]; label: string }[];
  cacheKey: string;
}

/** Lo que podría salir de una fila: determinista, para que la caché la reconozca. */
export function outgoingView(
  row: ExchangeRow,
  options: ExchangeOption[],
  privateNames: readonly string[],
): Outgoing | null {
  const text = maskDescription(row.description, { privateNames });
  if (!text) return null;
  const chosen: Outgoing["options"] = [];
  const labels = new Map<string, number>();
  for (const option of options) {
    if (option.kind !== "category") continue;
    const label = option.label.trim().replace(/\s+/g, " ");
    // Una etiqueta que necesita enmascarado (nombres, cifras) no sale.
    if (!label || label.length > 80 || maskDescription(label, { privateNames }) !== label)
      continue;
    labels.set(label.toLowerCase(), (labels.get(label.toLowerCase()) ?? 0) + 1);
    chosen.push({ kind: "category", label });
  }
  const unique = chosen.filter((option) => labels.get(option.label.toLowerCase()) === 1);
  // Otros tipos solo con etiqueta genérica y si hay exactamente uno: nunca sus etiquetas reales.
  // Las facturas nunca salen.
  for (const kind of ["owner_in", "owner_out", "loan", "transfer"] as const)
    if (options.filter((option) => option.kind === kind).length === 1)
      unique.push({ kind, label: GENERIC_LABELS[kind]! });
  if (unique.length < 2) return null;
  unique.sort((a, b) => (a.kind + a.label).localeCompare(b.kind + b.label));
  const direction = directionOf(row.amountPence);
  const cacheKey = sha256(JSON.stringify([text, direction, unique]));
  return { text, direction, options: unique, cacheKey };
}

function mapBack(
  stored: { kind: string; label: string },
  options: ExchangeOption[],
): ExchangeOption | null {
  const sameKind = options.filter((option) => option.kind === stored.kind);
  if (stored.kind !== "category") return sameKind.length === 1 ? sameKind[0] : null;
  const matches = sameKind.filter(
    (option) => option.label.trim().replace(/\s+/g, " ") === stored.label,
  );
  return matches.length === 1 ? matches[0] : null;
}

interface CacheEntry {
  decision: { kind: string; label: string } | null;
  expiresAt: string;
}

export function createEgressBoundary(
  config: EgressConfig,
  deps: BoundaryDeps = {},
): EgressBoundary {
  const fs = deps.fs ?? nodeEgressFs;
  const now = deps.now ?? (() => new Date());
  const dirs = {
    queries: join(config.stateDir, "queries"),
    pending: join(config.stateDir, "pending"),
    cache: join(config.stateDir, "cache"),
    rejected: join(config.stateDir, "rejected"),
  };
  const ledger = createEgressLedger(config.stateDir, fs);
  let transport: EgressTransport | undefined;
  const configAllows = () => config.mode === "hybrid";
  const allows = (privacy: PrivacyMode) => configAllows() && privacy === "hybrid";
  function getTransport() {
    if (!configAllows()) throw new Error("Egress disabled by local configuration");
    return (transport ??= (deps.createTransport ?? createFolderTransport)(
      config.exchangeDir,
      fs,
    ));
  }
  const safeId = (id: string) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))
      throw new Error("Invalid query id");
    return id;
  };

  async function readJson(path: string): Promise<unknown> {
    try {
      return JSON.parse(await fs.readFile(path));
    } catch {
      return undefined;
    }
  }
  async function records(): Promise<QueryRecord[]> {
    const out: QueryRecord[] = [];
    for (const name of await fs.readdir(dirs.queries)) {
      const parsed = queryRecordSchema.safeParse(await readJson(join(dirs.queries, name)));
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  }
  async function cached(cacheKey: string): Promise<CacheEntry | undefined> {
    const value = (await readJson(join(dirs.cache, cacheKey + ".json"))) as
      | CacheEntry
      | undefined;
    if (!value || typeof value.expiresAt !== "string") return undefined;
    if (Date.parse(value.expiresAt) <= now().getTime()) {
      await fs.rm(join(dirs.cache, cacheKey + ".json"));
      return undefined;
    }
    return value;
  }
  async function remember(cacheKey: string, decision: CacheEntry["decision"]) {
    await fs.mkdir(dirs.cache);
    const entry: CacheEntry = {
      decision,
      expiresAt: new Date(now().getTime() + config.cacheTtlMs).toISOString(),
    };
    await fs.writeFile(join(dirs.cache, cacheKey + ".json"), JSON.stringify(entry));
  }
  async function forget(record: QueryRecord) {
    await fs.rm(join(dirs.pending, record.id + ".json"));
    await fs.rm(join(dirs.queries, record.id + ".json"));
    if (record.state === "sent") await getTransport().withdraw(record.id);
  }

  /** Valida el paquete exacto, lo registra y solo entonces lo entrega. */
  async function deliver(record: QueryRecord, body: string) {
    const packet = queryPacketSchema.parse(JSON.parse(body));
    if (packet.id !== record.id) throw new Error("Packet mismatch");
    const flat = body.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (const name of config.privateNames)
      if (flat.includes(name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()))
        throw new Error("Private name in packet");
    const target = getTransport();
    await ledger.append({
      at: now().toISOString(),
      id: record.id,
      transport: target.name,
      reason: "doubtful_local",
      approval: config.approval,
      packet: body,
    });
    await target.send(record.id, body);
    await fs.writeFile(
      join(dirs.queries, record.id + ".json"),
      JSON.stringify({ ...record, state: "sent" } satisfies QueryRecord),
    );
    deps.logger?.info("egress_sent", { status: "sent" });
  }

  async function collect() {
    const result = { accepted: 0, rejected: [] as AnswerRejection[], expired: 0 };
    if (!configAllows()) return result;
    const all = await records();
    const live = new Map<string, QueryRecord>();
    for (const record of all) {
      if (Date.parse(record.expiresAt) <= now().getTime()) {
        await forget(record);
        result.expired++;
      } else live.set(record.id, record);
    }
    const target = getTransport();
    for (const name of await target.listAnswers()) {
      const id = ANSWER_FILE.exec(name)?.[1];
      const pending = id ? live.get(id) : undefined;
      let raw = "";
      let check: ReturnType<typeof checkAnswer>;
      const size = await target.answerSize(name).catch(() => Infinity);
      if (size > config.maxAnswerBytes) check = { ok: false, code: "too_large" };
      else {
        raw = await target.readAnswer(name);
        check = checkAnswer(name, raw, pending ?? all.find((r) => r.id === id), {
          now: now(),
          maxBytes: config.maxAnswerBytes,
        });
      }
      if (!check.ok) {
        await fs.mkdir(dirs.rejected);
        const stamp = now().toISOString().replace(/[:.]/g, "-");
        await fs.writeFile(
          join(dirs.rejected, `${stamp}-${check.code}-${name.replace(/[^\w.-]/g, "_").slice(0, 60)}.txt`),
          raw,
        );
        await target.removeAnswer(name);
        result.rejected.push(check.code);
        deps.logger?.warn("egress_answer_rejected", { failure: check.code });
        continue;
      }
      const record = pending!;
      for (const decision of check.decisions) {
        const row = record.rows.find((r) => r.key === decision.row)!;
        const option = record.options.find((o) => o.key === decision.option);
        await remember(row.cacheKey, option ? { kind: option.kind, label: option.label } : null);
      }
      await target.removeAnswer(name);
      await forget(record);
      result.accepted++;
      deps.logger?.info("egress_answer_accepted", { status: "accepted" });
    }
    return result;
  }

  return {
    allows,
    async lookup(privacy, row, options) {
      if (!allows(privacy)) return { status: "blocked" };
      const view = outgoingView(row, options, config.privateNames);
      if (!view) return { status: "unsendable" };
      await collect();
      const hit = await cached(view.cacheKey);
      if (hit)
        return {
          status: "answered",
          option: hit.decision ? mapBack(hit.decision, options) : null,
        };
      const waiting = (await records()).some((record) =>
        record.rows.some((r) => r.cacheKey === view.cacheKey),
      );
      return { status: waiting ? "pending" : "miss" };
    },
    async enqueue(privacy, row, options) {
      if (!allows(privacy)) return { status: "blocked" };
      const view = outgoingView(row, options, config.privateNames);
      if (!view) return { status: "unsendable" };
      if (await cached(view.cacheKey)) return { status: "pending" };
      if ((await records()).some((r) => r.rows.some((x) => x.cacheKey === view.cacheKey)))
        return { status: "pending" };
      const id = randomUUID();
      const keys = new Set<string>();
      while (keys.size < view.options.length) keys.add("o" + randomBytes(4).toString("hex"));
      const optionKeys = [...keys];
      // Orden aleatorio de opciones: el orden no revela nada del plan de cuentas.
      const order = view.options.map((option, i) => ({ option, key: optionKeys[i] }));
      for (let i = order.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
      const rowKey = randomUUID();
      const packet: QueryPacket = {
        schema: QUERY_SCHEMA,
        version: EXCHANGE_VERSION,
        id,
        instructions: QUERY_INSTRUCTIONS,
        options: order.map(({ option, key }) => ({ key, label: option.label })),
        rows: [{ key: rowKey, text: view.text, direction: view.direction }],
      };
      const body = JSON.stringify(queryPacketSchema.parse(packet), null, 2);
      const created = now();
      const record: QueryRecord = {
        id,
        createdAt: created.toISOString(),
        expiresAt: new Date(created.getTime() + config.queryTtlMs).toISOString(),
        rows: [{ key: rowKey, cacheKey: view.cacheKey }],
        options: order.map(({ option, key }) => ({ key, kind: option.kind, label: option.label })),
        state: "awaiting_approval",
      };
      await fs.mkdir(dirs.queries);
      await fs.writeFile(join(dirs.queries, id + ".json"), JSON.stringify(record), true);
      if (config.approval === "each") {
        await fs.mkdir(dirs.pending);
        await fs.writeFile(join(dirs.pending, id + ".json"), body, true);
        deps.logger?.info("egress_awaiting_approval", { status: "pending" });
      } else await deliver(record, body);
      return { status: "pending" };
    },
    collect,
    async listPending() {
      if (!configAllows()) return [];
      const out: QueryPacket[] = [];
      for (const name of await fs.readdir(dirs.pending)) {
        const parsed = queryPacketSchema.safeParse(await readJson(join(dirs.pending, name)));
        if (parsed.success) out.push(parsed.data);
      }
      return out;
    },
    async counts() {
      if (!configAllows()) return { awaitingApproval: 0, sent: 0 };
      const live = (await records()).filter(
        (record) => Date.parse(record.expiresAt) > now().getTime(),
      );
      return {
        awaitingApproval: live.filter((r) => r.state === "awaiting_approval").length,
        sent: live.filter((r) => r.state === "sent").length,
      };
    },
    async approve(id) {
      if (!configAllows()) throw new Error("Egress disabled by local configuration");
      safeId(id);
      const record = (await records()).find((r) => r.id === id);
      if (!record || record.state !== "awaiting_approval") throw new Error("No such pending query");
      if (Date.parse(record.expiresAt) <= now().getTime()) {
        await forget(record);
        throw new Error("Query expired");
      }
      const body = await fs.readFile(join(dirs.pending, id + ".json"));
      await deliver(record, body);
      await fs.rm(join(dirs.pending, id + ".json"));
    },
    async reject(id) {
      safeId(id);
      const record = (await records()).find((r) => r.id === id);
      if (!record || record.state !== "awaiting_approval") throw new Error("No such pending query");
      // El dueño dijo que no: se recuerda para no volver a preguntar por la misma fila.
      for (const row of record.rows) await remember(row.cacheKey, null);
      await forget(record);
    },
    listEgress: () => ledger.list(),
  };
}
