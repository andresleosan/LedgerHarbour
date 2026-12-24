import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { answerRepeatedReads, readOnce, readTogether } from "../../../src/db/read-once";
import { users } from "../../../src/db/schema";
import { createTestDatabase } from "../../../src/db/test-database";

/** The rule that makes a screen ask each question once: it must never give an answer from another operation, or an old one. */
describe("asking the database once per operation", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  const sent = vi.fn<(question: unknown) => void>();
  beforeAll(async () => {
    database = await createTestDatabase();
    const client = (database.db as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client;
    const query = client.query.bind(client);
    client.query = (...args) => { sent(args[0]); return query(...args); };
    answerRepeatedReads(client);
    await database.db.insert(users).values({ id: "one", email: "one@example.test", normalizedEmail: "one@example.test", displayName: "One", providerId: "one", verificationState: "verified" });
  });
  afterAll(async () => { await database.close(); });
  const nameOf = async (id = "one") => (await database.db.select({ name: users.displayName }).from(users).where(eq(users.id, id)))[0]?.name;
  const times = async (run: () => Promise<unknown>) => { sent.mockClear(); await run(); return sent.mock.calls.length; };

  it("sends an equal question once inside an operation, and always outside", async () => {
    expect(await times(async () => { await nameOf(); await nameOf(); })).toBe(2);
    expect(await times(() => readOnce(async () => { await Promise.all([nameOf(), nameOf()]); expect(await nameOf()).toBe("One"); }))).toBe(1);
    expect(await times(() => readOnce(async () => { await nameOf("one"); await nameOf("two"); }))).toBe(2);
    expect(await times(() => Promise.all([readOnce(() => nameOf()), readOnce(() => nameOf())]))).toBe(2);
  });

  it("gives each reader its own rows", async () => {
    await readOnce(async () => {
      const [first] = await database.db.select().from(users);
      first.displayName = "Changed by a reader";
      expect((await database.db.select().from(users))[0].displayName).toBe("One");
    });
  });

  it("forgets everything when something is written, in a transaction or not", async () => {
    await readOnce(async () => {
      const together = () => readTogether(database.db as never, "names", nameOf as () => Promise<string | undefined>);
      expect([await nameOf(), await together()]).toEqual(["One", "One"]);
      await database.db.update(users).set({ displayName: "Two" }).where(eq(users.id, "one"));
      expect([await nameOf(), await together()]).toEqual(["Two", "Two"]);
      await database.db.transaction(async (transaction) => { await transaction.update(users).set({ displayName: "Three" }).where(eq(users.id, "one")); });
      expect([await nameOf(), await together()]).toEqual(["Three", "Three"]);
      await database.db.execute(sql`UPDATE users SET display_name = 'One' WHERE id = 'one'`);
      expect([await nameOf(), await together()]).toEqual(["One", "One"]);
    });
  });

  it("asks again after a failure, and does not share outside an operation", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("lost")).mockResolvedValue("found");
    expect(readTogether(database.db as never, "x", load)).toBeNull();
    await readOnce(async () => {
      await expect(readTogether(database.db as never, "x", load)).rejects.toThrow("lost");
      expect(await readTogether(database.db as never, "x", load)).toBe("found");
      expect(await readTogether(database.db as never, "x", load)).toBe("found");
    });
    expect(load).toHaveBeenCalledTimes(2);
  });
});
