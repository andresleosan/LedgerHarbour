/**
 * The acceptance harness (Task 12). It drives the REAL route handlers of `src/app/api` against either persistence mode:
 * the in-memory context or a PostgreSQL context on PGlite. It does not swap the ledger, the registry or the close checks.
 *
 * Each test file installs two mocks at its top (they must be literal in the file, vitest hoists them):
 *
 *   vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => acceptanceState().identity }));
 *   vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
 *     const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
 *     return { ...actual, getPersistenceContext: () => acceptanceState().persistence ?? actual.getPersistenceContext() };
 *   });
 *
 * where `acceptanceState()` is `(globalThis as { __acceptance?: AcceptanceState }).__acceptance ?? {}`; this file sets it.
 */
import { randomUUID } from "node:crypto";

import { vi } from "vitest";

import { createTestDatabase } from "../../src/db/test-database";
import type { AuthIdentity } from "../../src/modules/auth/auth-provider";
import type { StorageAdapter } from "../../src/modules/documents/storage-adapter";
import { createPersistenceContext, type PersistenceContext } from "../../src/modules/persistence/repository-factory";
import { resetRateLimitersForTests } from "../../src/modules/security/rate-limit";
import { resolveOnboardingActor } from "../../src/modules/tenancy/business-service";
import type { BusinessId, UserId } from "../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../helpers/business-fixtures";

export type AcceptanceMode = "memory" | "postgres";
export interface AcceptanceState { identity?: AuthIdentity | null; persistence?: PersistenceContext }
export const acceptanceState = (): AcceptanceState => ((globalThis as { __acceptance?: AcceptanceState }).__acceptance ??= {});

/** Private storage that keeps documents in memory, so no test writes to disk. */
class MemoryStorage implements StorageAdapter {
  readonly values = new Map<string, Uint8Array>();
  async put(input: { objectKey: string; data: Uint8Array }) { this.values.set(input.objectKey, input.data.slice()); return { objectKey: input.objectKey, sizeBytes: input.data.byteLength }; }
  async get(objectKey: string) {
    const data = this.values.get(objectKey);
    if (!data) throw new Error("missing object");
    return new ReadableStream({ start(controller) { controller.enqueue(data.slice()); controller.close(); } });
  }
  async delete(objectKey: string) { this.values.delete(objectKey); }
}

// ---------------------------------------------------------------- the route table, generated from the files

declare global {
  interface ImportMeta { glob(pattern: string): Record<string, () => Promise<Record<string, unknown>>> }
}

const LOADERS = import.meta.glob("../../src/app/api/**/route.ts");
const PREFIX = "../../src/app/api/";
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export const METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

export interface RouteEntry {
  /** For example `businesses/[businessId]/sales/invoices`. */
  pattern: string;
  segments: string[];
  file: string;
  load: () => Promise<Record<string, unknown>>;
}

export const ROUTES: RouteEntry[] = Object.entries(LOADERS).map(([file, load]) => {
  const pattern = file.slice(PREFIX.length).replace(/\/route\.ts$/, "");
  return { pattern, segments: pattern.split("/"), file, load };
}).sort((left, right) => left.pattern.localeCompare(right.pattern));

/** Every route file of the application that lives under `businesses/[businessId]/`. */
export const BUSINESS_ROUTES = ROUTES.filter((route) => route.pattern.startsWith("businesses/[businessId]/"));

/** The methods a route file exports. */
export async function methodsOf(route: RouteEntry): Promise<HttpMethod[]> {
  const module = await route.load();
  return METHODS.filter((method) => typeof module[method] === "function");
}

/** Static segments win over `[param]` segments, as in Next.js. */
function match(path: string): { route: RouteEntry; params: Record<string, string> } | null {
  const given = path.replace(/^\/api\//, "").replace(/^\//, "").split("/");
  let best: { route: RouteEntry; params: Record<string, string>; score: number } | null = null;
  for (const route of ROUTES) {
    if (route.segments.length !== given.length) continue;
    const params: Record<string, string> = {};
    let score = 0;
    let ok = true;
    route.segments.forEach((segment, index) => {
      if (segment.startsWith("[")) params[segment.slice(1, -1)] = decodeURIComponent(given[index]);
      else if (segment === given[index]) score += 1;
      else ok = false;
    });
    if (ok && (!best || score > best.score)) best = { route, params, score };
  }
  return best;
}

// ---------------------------------------------------------------- calls

export interface CallResult<T = unknown> {
  status: number;
  body: T;
  text: string;
  headers: Headers;
  bytes: Uint8Array;
}

export interface CallOptions {
  /** Signs in as this identity for the call (the world's owner by default). `null` is an anonymous caller. */
  as?: AuthIdentity | null;
  /** A raw body (a `FormData`, text) instead of JSON. */
  raw?: BodyInit;
  headers?: Record<string, string>;
}

export async function callRoute<T = unknown>(method: HttpMethod, path: string, body?: unknown, options: CallOptions = {}): Promise<CallResult<T>> {
  const [pathname, query] = path.split("?");
  const found = match(pathname);
  if (!found) throw new Error(`No route file matches ${method} ${path}`);
  const module = await found.route.load();
  const handler = module[method] as ((request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>) | undefined;
  if (!handler) throw new Error(`${found.route.pattern} does not export ${method}`);
  const state = acceptanceState();
  if (options.as !== undefined) state.identity = options.as;
  const headers = new Headers({ ...(options.headers ?? {}) });
  let payload: BodyInit | undefined;
  if (options.raw instanceof FormData) {
    // Encode here so the request declares its length, as a browser does.
    const encoded = new Request("http://localhost/", { method: "POST", body: options.raw });
    payload = await encoded.arrayBuffer();
    headers.set("content-type", encoded.headers.get("content-type")!);
    headers.set("content-length", String((payload as ArrayBuffer).byteLength));
  } else if (options.raw !== undefined) payload = options.raw;
  else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers.set("content-type", "application/json");
  }
  if (typeof payload === "string") headers.set("content-length", String(new TextEncoder().encode(payload).byteLength));
  resetRateLimitersForTests();
  const request = new Request(`http://localhost/api/${found.route.pattern}${query ? `?${query}` : ""}`, { method, headers, ...(payload === undefined || method === "GET" ? {} : { body: payload }) });
  const response = await handler(request, { params: Promise.resolve(found.params) });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let parsed: unknown = text;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* not JSON: the text stays */ }
  return { status: response.status, body: parsed as T, text, headers: response.headers, bytes };
}

// ---------------------------------------------------------------- the world

export interface World {
  mode: AcceptanceMode;
  persistence: PersistenceContext;
  /** The owner of the business made by `openBusiness`. */
  owner: AuthIdentity;
  ownerId: UserId;
  businessId: BusinessId;
  /** `/api/businesses/<id>` */
  base: string;
  call<T = unknown>(method: HttpMethod, path: string, body?: unknown, options?: CallOptions): Promise<CallResult<T>>;
  /** Like `call`, but throws unless the status is below 300, naming the route and the answer. */
  ok<T = unknown>(method: HttpMethod, path: string, body?: unknown, options?: CallOptions): Promise<T>;
  /** A new person, optionally a member of the business with a role. Not signed in until `as` names them. */
  addPerson(role: string | null, label?: string): Promise<{ identity: AuthIdentity; userId: UserId }>;
  /** `domain_event_failed` audit events of the business: handlers swallow their errors, so a book asserts this is 0. */
  domainEventFailures(): Promise<number>;
  close(): Promise<void>;
}

function identityFor(label: string): AuthIdentity {
  const suffix = randomUUID().slice(0, 8);
  return { provider: "firebase", providerUserId: `acc-${label}-${suffix}`, email: `acc-${label}-${suffix}@example.test`, displayName: `Acceptance ${label}`, emailVerified: true };
}

/**
 * A business with an owner and nothing else, on a fresh persistence context of the mode. In PostgreSQL mode the database is
 * a PGlite instance with every migration applied. The caller sets `vi.useFakeTimers({ toFake: ["Date"] })` first if it
 * pins the date (`pinDate`).
 */
export async function createWorld(mode: AcceptanceMode, label = "book"): Promise<World> {
  process.env.OCR_PROVIDER = "fake"; // the only reader a test may use: nothing leaves the process
  const database = mode === "postgres" ? await createTestDatabase() : undefined;
  const base = createPersistenceContext(database ? { mode, database: database.db } : { mode });
  const persistence: PersistenceContext = { ...base, storage: new MemoryStorage() };
  const state = acceptanceState();
  state.persistence = persistence;
  const owner = identityFor(`${label}-owner`);
  const business = await createApprovedBusiness(persistence.tenancyRepository, `Acceptance ${label} ${randomUUID().slice(0, 6)}`, owner);
  const ownerId = await resolveOnboardingActor(persistence.tenancyRepository, owner);
  state.identity = owner;
  const baseUrl = `/api/businesses/${business.id}`;
  const world: World = {
    mode, persistence, owner, ownerId, businessId: business.id as BusinessId, base: baseUrl,
    call: (method, path, body, options) => callRoute(method, path, body, { as: owner, ...options }),
    async ok(method, path, body, options) {
      const result = await callRoute(method, path, body, { as: owner, ...options });
      if (result.status >= 300) throw new Error(`${method} ${path} answered ${result.status}: ${result.text.slice(0, 400)}`);
      return result.body as never;
    },
    async addPerson(role, personLabel = role ?? "stranger") {
      const identity = identityFor(personLabel);
      const userId = await persistence.tenancyRepository.upsertUser(identity);
      if (role) await persistence.tenancyRepository.createMembership({ membershipId: randomUUID(), userId, businessId: business.id, role: role as never, isActive: true, status: "active" });
      return { identity, userId };
    },
    async domainEventFailures() {
      return (await persistence.tenancyRepository.listAuditEvents(business.id)).filter((event) => event.type === "domain_event_failed").length;
    },
    async close() {
      state.persistence = undefined;
      state.identity = undefined;
      await persistence.close();
      await database?.close();
    },
  };
  return world;
}

/** Pins the clock date only (PGlite needs real timers). Returns the restore function. */
export function pinDate(isoInstant: string): () => void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(isoInstant));
  return () => { vi.useRealTimers(); };
}

/** Runs an action twice and checks that the second run changed nothing the snapshot can see. */
export async function twice<T>(snapshot: () => Promise<unknown>, action: () => Promise<T>): Promise<{ first: T; second: T; before: unknown; after: unknown }> {
  const first = await action();
  const before = await snapshot();
  const second = await action();
  const after = await snapshot();
  return { first, second, before, after };
}
