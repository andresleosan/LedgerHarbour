/**
 * The world of the screen measurements. A test file that uses it installs these two mocks at its top (vitest hoists them):
 *
 *   vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => acceptanceState().identity }));
 *   vi.mock("pg", async () => ({ Pool: (await import("./metered-pool")).MeteredPool }));
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import type { PGlite } from "@electric-sql/pglite";

import { createTestDatabase } from "../../../src/db/test-database";
import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import type { StorageAdapter } from "../../../src/modules/documents/storage-adapter";
import { getPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { resolveOnboardingActor } from "../../../src/modules/tenancy/business-service";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import type { OpenBooks } from "../../acceptance/books";
import { acceptanceState, callRoute, type World } from "../../acceptance/harness";
import { createApprovedBusiness } from "../../helpers/business-fixtures";
import { fillBusiness, type BusinessSize } from "./big-business";
import { serveDatabase, type DatabaseMeter } from "./metered-pool";

export type FilledWorld = Pick<World, "businessId" | "base" | "call" | "ok" | "persistence" | "owner" | "ownerId">;
export interface ScreensWorld {
  world: FilledWorld;
  books: OpenBooks;
  meter: DatabaseMeter;
  /** Makes this the database the app is configured with, and its owner the person signed in. */
  enter(): void;
  close(): Promise<void>;
}
interface Kept { businessId: BusinessId; ownerId: UserId; owner: AuthIdentity; books: OpenBooks }

/** What the filling uploads (the workbook) stays in memory. The app keeps one storage per process, so it is set before anything asks for it. */
const files = new Map<string, Uint8Array>();
const storage: StorageAdapter = {
  async put({ objectKey, data }) { files.set(objectKey, data.slice()); return { objectKey, sizeBytes: data.byteLength }; },
  async get(objectKey) { return new Response((files.get(objectKey) ?? new Uint8Array()) as BodyInit).body!; },
  async delete(objectKey) { files.delete(objectKey); },
};

/** A filled business whose questions to the database are counted. `file`, when given, keeps the filled database between runs. */
export async function openScreensWorld(size: BusinessSize, file?: string): Promise<ScreensWorld> {
  const kept = file && existsSync(`${file}.json`) ? JSON.parse(readFileSync(`${file}.json`, "utf8")) as Kept : null;
  const { PGlite: Database } = await import("@electric-sql/pglite");
  const client = kept ? new Database({ loadDataDir: new Blob([readFileSync(`${file}.tar`)]) }) : ((await createTestDatabase()).db as unknown as { $client: PGlite }).$client;
  await client.waitReady;
  const url = `postgres://screens.test/${randomUUID()}`;
  const meter = serveDatabase(url, client);
  const enter = (owner: AuthIdentity) => {
    process.env.PERSISTENCE_MODE = "postgres";
    process.env.DATABASE_URL = url;
    process.env.OCR_PROVIDER = "fake";
    process.env.LH_IDENTIFIER_KEY = "0".repeat(64); // of the invented business only
    acceptanceState().identity = owner;
  };
  const worldOf = (persistence: PersistenceContext, made: Omit<Kept, "books">): FilledWorld => {
    const call: World["call"] = (method, path, body, options) => callRoute(method, path, body, { as: made.owner, ...options });
    return {
      ...made, persistence, call, base: `/api/businesses/${made.businessId}`,
      async ok(method, path, body, options) {
        const result = await call(method, path, body, options);
        if (result.status >= 300) throw new Error(`${method} ${path} answered ${result.status}: ${result.text.slice(0, 400)}`);
        return result.body as never;
      },
    };
  };
  let made = kept;
  if (!made) {
    const suffix = randomUUID().slice(0, 8);
    const owner: AuthIdentity = { provider: "firebase", providerUserId: `screens-${suffix}`, email: `screens-${suffix}@example.test`, displayName: "Screens owner", emailVerified: true };
    enter(owner);
    const persistence = getPersistenceContext();
    const businessId = (await createApprovedBusiness(persistence.tenancyRepository, `Screens ${suffix}`, owner)).id as BusinessId;
    const ownerId = await resolveOnboardingActor(persistence.tenancyRepository, owner);
    persistence.storage = storage;
    const books = await fillBusiness(worldOf(persistence, { businessId, ownerId, owner }), size, client);
    // The planner of a filled database, as PostgreSQL's own autovacuum keeps it.
    await client.exec("ANALYZE");
    made = { businessId, ownerId, owner, books };
    if (file) {
      writeFileSync(`${file}.tar`, Buffer.from(await (await client.dumpDataDir("none")).arrayBuffer()));
      writeFileSync(`${file}.json`, JSON.stringify(made));
    }
  }
  const { books, owner, ...rest } = made;
  enter(owner);
  return { world: worldOf(getPersistenceContext(), { ...rest, owner }), books, meter, enter: () => enter(owner), close: () => client.close() };
}
