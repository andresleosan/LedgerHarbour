import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { join } from "node:path";
import type { LineProposalInput, PrivacyMode } from "../contract.ts";
import type { Logger } from "../types.ts";
import { cleanText, leaks, type CleanOptions } from "./cleaner.ts";
import { codesIn, printsCodes } from "./codes.ts";
import type { EgressConfig } from "./config.ts";
import { createFolderTransport, type EgressTransport } from "./folder-transport.ts";
import { nodeEgressFs, type EgressFs } from "./fs.ts";
import { ANSWER_FILE, checkAnswer, type AnswerRejection } from "./inbox.ts";
import { createEgressLedger, sha256 } from "./ledger.ts";
import {
  EXCHANGE_VERSION,
  QUERY_INSTRUCTIONS,
  QUERY_SCHEMA,
  documentPacketSchema,
  queryPacketSchema,
  queryRecordSchema,
  type DocumentPacket,
  type QueryPacket,
  type QueryRecord,
} from "./packet.ts";

// La única puerta por la que algo puede salir del PC.
// Orden fijo: doble llave → limpiar nombres, direcciones y cuentas → validar contra el esquema →
// última comprobación (`leaks`) → registrar → entregar.

export type ExchangeOption = LineProposalInput["options"][number];
export interface ExchangeRow {
  /** AAAA-MM-DD. */
  date: string;
  description: string;
  amountPence: number;
}
/** Con qué se limpia la fila: sin `findSensitive`, solo reglas. */
export type CleanWith = Pick<CleanOptions, "findSensitive" | "signal">;
export type LookupResult =
  | { status: "blocked" }
  | { status: "unsendable" }
  | { status: "miss" }
  | { status: "pending" }
  | { status: "answered"; option: ExchangeOption | null };
export type EnqueueResult = { status: "blocked" | "unsendable" | "pending" };

/** Lo que una petición aporta a la frontera: privacidad, ámbito opaco del negocio y nombres. */
export interface EgressRequest {
  privacy: PrivacyMode;
  /** Hash estable y opaco del negocio (nunca su id). Sin él no hay híbrido. */
  scope?: string;
  /** Nombres que la app sabe privados (negocio, miembros, contactos); se suman a los locales. */
  privateNames?: readonly string[];
}

export interface EgressBoundary {
  /**
   * Doble llave: la configuración local del lector Y la petición del trabajo. La frontera
   * raíz no tiene ámbito y por eso nunca permite salir: hay que pedir `forRequest`.
   */
  allows(privacy: PrivacyMode): boolean;
  /** Solo la primera llave (configuración local en híbrido): para recoger y aprobar. */
  enabled(): boolean;
  /** Vista de la frontera para una petición: caché y consultas separadas por su ámbito. */
  forRequest(request: EgressRequest): EgressBoundary;
  /** Respuesta externa ya recibida (caché) o consulta en curso para esta fila. */
  lookup(privacy: PrivacyMode, row: ExchangeRow, options: ExchangeOption[]): Promise<LookupResult>;
  /** Limpia la fila y encola su consulta (en pending/ si hay que aprobarla, si no la entrega). */
  enqueue(
    privacy: PrivacyMode,
    row: ExchangeRow,
    options: ExchangeOption[],
    clean?: CleanWith,
  ): Promise<EnqueueResult>;
  /** Los nombres que no pueden salir en esta petición: los locales y los que mandó la app. */
  privateNames: readonly string[];
  /** Si esta petición puede mandar texto de un documento: las dos llaves, ámbito y aprobación automática. */
  allowsDocuments(privacy: PrivacyMode): boolean;
  /**
   * La última puerta de un documento: valida la parte ya limpia, comprueba que no quede nada sensible, la anota
   * en el registro de salida y solo entonces devuelve el texto exacto que puede salir. Si no, lanza un error.
   */
  releaseDocument(privacy: PrivacyMode, packet: DocumentPacket): Promise<string>;
  /** Recoge y valida respuestas de inbox/ y retira consultas caducadas. */
  collect(): Promise<{ accepted: number; rejected: AnswerRejection[]; expired: number }>;
  /** Vista previa: paquetes exactos que esperan aprobación. */
  listPending(): Promise<QueryPacket[]>;
  /** Cuántas consultas esperan aprobación y cuántas salieron sin respuesta aún. Sin contenido. */
  counts(): Promise<{ awaitingApproval: number; sent: number }>;
  approve(id: string): Promise<void>;
  reject(id: string): Promise<void>;
  listEgress(): ReturnType<ReturnType<typeof createEgressLedger>["list"]>;
  /**
   * Con la configuración en local: retira de outbox/ lo que ya se había enviado (y descarta lo
   * que esperaba aprobación), dejando constancia en el registro de salida. Se llama al arrancar.
   */
  retireIfLocal(): Promise<number>;
}

export interface BoundaryDeps {
  fs?: EgressFs;
  /** Solo se llama con las dos llaves en híbrido. */
  createTransport?: (exchangeDir: string, fs: EgressFs) => EgressTransport;
  now?: () => Date;
  logger?: Logger;
  /** Se llama tras cada línea nueva del registro de salida, antes de entregar el paquete. No debe lanzar ni esperar. */
  onRecorded?: () => void;
}

interface OutgoingOption {
  kind: ExchangeOption["kind"];
  label: string;
}
const oneLine = (text: string) => text.trim().replace(/[\s\p{Cc}]+/gu, " ");

/** Opciones que se pueden reconocer a la vuelta: con etiqueta y sin otra igual de su tipo. */
function usableOptions(options: ExchangeOption[]): OutgoingOption[] {
  const all = options.map(({ kind, label }) => ({ kind, label: oneLine(label) })).filter((option) => option.label);
  const key = (option: OutgoingOption) => option.kind + "\n" + option.label.toLowerCase();
  const times = new Map<string, number>();
  for (const option of all) times.set(key(option), (times.get(key(option)) ?? 0) + 1);
  return all
    .filter((option) => times.get(key(option)) === 1)
    .sort((a, b) => (a.kind + a.label < b.kind + b.label ? -1 : 1));
}

/** Si vale la pena preguntar por la fila: una palabra de tres letras o un código, y dos opciones. */
function askable(row: ExchangeRow, options: OutgoingOption[]) {
  const text = oneLine(row.description);
  return options.length >= 2 && /\p{L}{3}/u.test(text) && !printsCodes([text, ...options.map((o) => o.label)].join("\n"));
}

/**
 * La clave de la caché: un hash de la fila y las opciones reales, que solo vive en la carpeta privada. Así se
 * reconoce una fila sin volver a limpiarla. El ámbito entra en ella: la respuesta de un negocio nunca sirve a otro.
 */
const cacheKeyOf = (row: ExchangeRow, options: OutgoingOption[], scope: string) =>
  sha256(JSON.stringify([EXCHANGE_VERSION, scope, row.date, oneLine(row.description), row.amountPence, options]));

/**
 * La fila y las etiquetas con los datos sensibles cambiados por códigos, limpiadas a la vez: la misma persona lleva
 * el mismo código en el movimiento y en la factura que puede pagar. null si no se pueden volver a separar.
 */
async function cleanRow(
  row: ExchangeRow,
  options: OutgoingOption[],
  privateNames: readonly string[],
  how: CleanWith,
): Promise<{ text: string; labels: string[] } | null> {
  const parts = [oneLine(row.description), ...options.map((option) => option.label)];
  const cleaned = (await cleanText(parts.join("\n"), { ...how, privateNames })).text.split("\n").map(oneLine);
  if (cleaned.length !== parts.length || cleaned.some((part) => !part)) return null;
  const [text, ...labels] = cleaned;
  return /\p{L}{3}/u.test(text) || codesIn(text).size ? { text, labels } : null;
}

function mapBack(
  stored: { kind: string; label: string },
  options: ExchangeOption[],
): ExchangeOption | null {
  const matches = options.filter(
    (option) => option.kind === stored.kind && oneLine(option.label) === stored.label,
  );
  return matches.length === 1 ? matches[0] : null;
}

const SCOPE = /^[a-f0-9]{16,64}$/;
/** Tope de stateDir/rejected/: se borran las más antiguas. */
const REJECTED_MAX_FILES = 200;
const REJECTED_MAX_BYTES = 4 * 1024 * 1024;

/** ¿Aparece `name` en `text` como palabra(s) completa(s), sin mayúsculas ni acentos? */
function containsName(text: string, name: string) {
  const flat = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const needle = flat(name.trim()).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  if (!needle) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${needle}(?![\\p{L}\\p{N}])`, "u").test(flat(text));
}

/** Última comprobación de lo que va a salir, código o no de por medio: ante la duda, no sale. */
function refuseLeaks(texts: string[], names: readonly string[]) {
  if (texts.some((text) => names.some((name) => containsName(text, name)))) throw new Error("Private name in packet");
  if (texts.some((text) => leaks(text, names).length)) throw new Error("Sensitive data in packet");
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
  const writeEntry: typeof ledger.append = async (entry) => {
    const line = await ledger.append(entry);
    deps.onRecorded?.();
    return line;
  };
  let transport: EgressTransport | undefined;
  const configAllows = () => config.mode === "hybrid";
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

  /**
   * Valida el paquete exacto, lo registra y solo entonces lo entrega. Si no puede salir
   * (esquema, nombre privado, transporte), la consulta se olvida: no quedan registros huérfanos.
   */
  async function deliver(record: QueryRecord, body: string) {
    try {
      const packet = queryPacketSchema.parse(JSON.parse(body));
      if (packet.id !== record.id) throw new Error("Packet mismatch");
      // Solo lo que es texto de la fila o etiqueta: el resto del paquete es fijo (esquema).
      const texts = [...packet.rows.map((row) => row.text), ...packet.options.map((o) => o.label)];
      const names = [...config.privateNames, ...(record.names ?? [])];
      refuseLeaks(texts, names);
      const target = getTransport();
      await writeEntry({
        at: now().toISOString(),
        id: record.id,
        transport: target.name,
        reason: "line",
        approval: config.approval,
        packet: body,
      });
      await target.send(record.id, body);
    } catch (error) {
      await forget({ ...record, state: "awaiting_approval" }).catch(() => {});
      deps.logger?.warn("egress_blocked", { status: "blocked" });
      throw error;
    }
    const sent: QueryRecord = { ...record, state: "sent" };
    await fs.writeFile(join(dirs.queries, record.id + ".json"), JSON.stringify(sent));
    deps.logger?.info("egress_sent", { status: "sent" });
  }

  /** Guarda una respuesta rechazada para que el dueño la vea, con un tope de archivos y bytes. */
  async function keepRejected(code: string, name: string, raw: string) {
    await fs.mkdir(dirs.rejected);
    const stamp = now().toISOString().replace(/[:.]/g, "-");
    await fs.writeFile(
      join(dirs.rejected, `${stamp}-${code}-${name.replace(/[^\w.-]/g, "_").slice(0, 60)}.txt`),
      raw.slice(0, config.maxAnswerBytes),
    );
    // Los nombres empiezan por la hora: el orden alfabético es el de llegada.
    const kept = (await fs.readdir(dirs.rejected)).sort().reverse();
    // Los tamaños se piden a la vez (no uno tras otro): con cientos de archivos, uno a uno es lento.
    const sizes = await Promise.all(
      kept.map((file) => fs.size(join(dirs.rejected, file)).catch(() => 0)),
    );
    let bytes = 0;
    for (const [i, file] of kept.entries()) {
      bytes += sizes[i];
      if (i >= REJECTED_MAX_FILES || bytes > REJECTED_MAX_BYTES)
        await fs.rm(join(dirs.rejected, file));
    }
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
    // Solo archivos normales `<uuid>.json`; cada entrada por separado: una no bloquea las demás.
    for (const name of await target.listAnswers()) {
      try {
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
          await keepRejected(check.code, name, raw);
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
      } catch {
        // Se queda donde está; la próxima recogida lo intenta de nuevo.
        deps.logger?.warn("egress_answer_unreadable", { status: "skipped" });
      }
    }
    return result;
  }

  async function listPending() {
    if (!configAllows()) return [];
    const out: QueryPacket[] = [];
    for (const name of await fs.readdir(dirs.pending)) {
      const parsed = queryPacketSchema.safeParse(await readJson(join(dirs.pending, name)));
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  }
  async function counts() {
    if (!configAllows()) return { awaitingApproval: 0, sent: 0 };
    const live = (await records()).filter(
      (record) => Date.parse(record.expiresAt) > now().getTime(),
    );
    return {
      awaitingApproval: live.filter((r) => r.state === "awaiting_approval").length,
      sent: live.filter((r) => r.state === "sent").length,
    };
  }
  async function approve(id: string) {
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
  }
  async function reject(id: string) {
    safeId(id);
    const record = (await records()).find((r) => r.id === id);
    if (!record || record.state !== "awaiting_approval") throw new Error("No such pending query");
    // El dueño dijo que no: se recuerda para no volver a preguntar por la misma fila.
    for (const row of record.rows) await remember(row.cacheKey, null);
    await forget(record);
  }
  async function retireIfLocal() {
    if (configAllows()) return 0;
    const live = await records();
    if (!live.length) return 0;
    // El transporte por carpeta, aunque la configuración ya no permita salir: solo para retirar.
    const folder = (deps.createTransport ?? createFolderTransport)(config.exchangeDir, fs);
    const present = new Set(await folder.listSent().catch(() => [] as string[]));
    let retired = 0;
    for (const record of live) {
      await fs.rm(join(dirs.pending, record.id + ".json"));
      if (record.state === "sent" && present.has(record.id + ".json")) {
        await folder.withdraw(record.id);
        await writeEntry({
          at: now().toISOString(),
          id: record.id,
          transport: folder.name,
          reason: "withdrawn_local",
          approval: config.approval,
          packet: "",
        });
        retired++;
      }
      await fs.rm(join(dirs.queries, record.id + ".json"));
    }
    if (retired) deps.logger?.info("egress_withdrawn", { status: "withdrawn" });
    return retired;
  }

  /** La vista de una petición: sin ámbito válido, nada sale. */
  function view(scope: string | undefined, requestNames: readonly string[]): EgressBoundary {
    const scoped = scope !== undefined && SCOPE.test(scope) ? scope : undefined;
    const names = [...new Set([...config.privateNames, ...requestNames])];
    const allows = (privacy: PrivacyMode) =>
      configAllows() && privacy === "hybrid" && scoped !== undefined;
    return {
      allows,
      enabled: configAllows,
      forRequest: (request) =>
        view(request.scope, (request.privateNames ?? []).filter((n) => n.trim().length >= 2)),
      async lookup(privacy, row, options) {
        if (!allows(privacy)) return { status: "blocked" };
        const usable = usableOptions(options);
        if (!askable(row, usable)) return { status: "unsendable" };
        const cacheKey = cacheKeyOf(row, usable, scoped!);
        await collect();
        const hit = await cached(cacheKey);
        if (hit)
          return {
            status: "answered",
            option: hit.decision ? mapBack(hit.decision, options) : null,
          };
        const waiting = (await records()).some((record) =>
          record.rows.some((r) => r.cacheKey === cacheKey),
        );
        return { status: waiting ? "pending" : "miss" };
      },
      privateNames: names,
      allowsDocuments: (privacy) => allows(privacy) && config.approval === "auto",
      async releaseDocument(privacy, packet) {
        if (!allows(privacy) || config.approval !== "auto") throw new Error("Egress not allowed for this document");
        const body = JSON.stringify(documentPacketSchema.parse(packet));
        try {
          refuseLeaks([packet.text], names);
        } catch (error) {
          deps.logger?.warn("egress_blocked", { status: "blocked" });
          throw error;
        }
        await writeEntry({
          at: now().toISOString(),
          id: packet.id,
          transport: "codex",
          reason: "document",
          approval: config.approval,
          packet: body,
        });
        deps.logger?.info("egress_sent", { status: "sent" });
        return body;
      },
      async enqueue(privacy, row, options, clean = {}) {
        if (!allows(privacy)) return { status: "blocked" };
        const usable = usableOptions(options);
        if (!askable(row, usable)) return { status: "unsendable" };
        const cacheKey = cacheKeyOf(row, usable, scoped!);
        if (await cached(cacheKey)) return { status: "pending" };
        if ((await records()).some((r) => r.rows.some((x) => x.cacheKey === cacheKey)))
          return { status: "pending" };
        const cleaned = await cleanRow(row, usable, names, clean);
        if (!cleaned) return { status: "unsendable" };
        const id = randomUUID();
        const keys = new Set<string>();
        while (keys.size < usable.length) keys.add("o" + randomBytes(4).toString("hex"));
        const optionKeys = [...keys];
        // Orden aleatorio de opciones: el orden no revela nada del plan de cuentas.
        const order = usable.map((option, i) => ({ option, key: optionKeys[i], sent: cleaned.labels[i] }));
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
          options: order.map(({ sent, key }) => ({ key, label: sent })),
          rows: [
            {
              key: rowKey,
              text: cleaned.text,
              date: row.date,
              amount: (row.amountPence / 100).toFixed(2),
              direction: row.amountPence < 0 ? "out" : "in",
            },
          ],
        };
        const body = JSON.stringify(queryPacketSchema.parse(packet), null, 2);
        const created = now();
        const record: QueryRecord = {
          id,
          createdAt: created.toISOString(),
          expiresAt: new Date(created.getTime() + config.queryTtlMs).toISOString(),
          rows: [{ key: rowKey, cacheKey }],
          options: order.map(({ option, key }) => ({
            key,
            kind: option.kind,
            label: option.label,
          })),
          state: "awaiting_approval",
          // Los nombres de la app, en la carpeta privada, para la última comprobación al aprobar.
          ...(requestNames.length ? { names: [...requestNames] } : {}),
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
      listPending,
      counts,
      approve,
      reject,
      listEgress: () => ledger.list(),
      retireIfLocal,
    };
  }

  return view(undefined, []);
}
