import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import type { TestProject } from "vitest/node";

import { createTestDatabase } from "../../src/db/test-database";

declare module "vitest" {
  interface ProvidedContext { templateDatabase: string }
}

/** Runs the real migrations once per run, through the real createTestDatabase, and keeps the resulting files as a template. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const folder = await mkdtemp(join(tmpdir(), "lh-template-db-"));
  const { db, close } = await createTestDatabase();
  const file = join(folder, "template.tar");
  await writeFile(file, Buffer.from(await (await (db as unknown as { $client: PGlite }).$client.dumpDataDir("none")).arrayBuffer()));
  await close();
  project.provide("templateDatabase", file);
  return () => rm(folder, { recursive: true, force: true });
}
