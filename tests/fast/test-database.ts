import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { inject } from "vitest";

import { schema } from "../../src/db/schema";
import type { createTestDatabase as original } from "../../src/db/test-database";

export { applyMigration, type TestDatabase } from "../../src/db/test-database";

let template: Promise<Blob> | undefined;

/** Same contract as src/db/test-database.ts: a new, private, migrated database. It opens a copy of the run's template. */
export const createTestDatabase: typeof original = async () => {
  template ??= readFile(inject("templateDatabase")).then((bytes) => new Blob([bytes]));
  const client = new PGlite({ loadDataDir: await template });
  await client.waitReady;
  return {
    db: drizzle(client, { schema }),
    execute: (sql: string) => client.exec(sql),
    close: () => client.close(),
  };
};
