import { AsyncLocalStorage } from "node:async_hooks";

import type { Database } from "./client";
import { databaseForOperation } from "./transaction-scope";

/** What one operation has already asked the database, by the exact question. It lives as long as the operation. */
type Answers = Map<string, Promise<unknown>>;

const asking = new AsyncLocalStorage<Answers>();

/**
 * Runs an operation that only reads, asking the database each exact question once: the services that make up a screen each
 * read the business's years, lines or profile for themselves. This is no cache: the answers belong to this one call and go
 * with it, so another request, another person or another business never sees them. A write inside the operation forgets
 * them all, and a transaction never uses them.
 */
export function readOnce<T>(operation: () => Promise<T>): Promise<T> {
  return asking.getStore() ? operation() : asking.run(new Map(), operation);
}

/** Only the query builder's plain selects, whose rows it copies into new objects; raw SQL gives its rows as they came. */
function repeatable(text: string, rowMode: unknown): boolean {
  return rowMode === "array" && /^select /i.test(text) && !/ for (update|no key update|share|key share)\b|nextval\(|advisory/i.test(text);
}

const asText = (_key: string, value: unknown) => (typeof value === "bigint" ? `${value}n` : value);

type AnyFunction = (...args: never[]) => Promise<unknown>;
interface PgClient { query: AnyFunction; connect?: AnyFunction; transaction?: AnyFunction }

const databases = new WeakMap<object, number>();
let known = 0;

/**
 * For a repository asked about many rows one at a time. Inside a `readOnce` operation the rows of the whole business are
 * read once, with `load`, and each question is answered from them; what `load` gives is shared, so hand out copies. Null
 * outside one, or in a transaction: there the repository asks for the single row, as always.
 */
export function readTogether<T>(database: Database, name: string, load: () => Promise<T>): Promise<T> | null {
  const answers = asking.getStore();
  if (!answers || databaseForOperation(database) !== database) return null;
  if (!databases.has(database)) databases.set(database, known += 1);
  const key = `${databases.get(database)}:${name}`;
  const before = answers.get(key) as Promise<T> | undefined;
  if (before) return before;
  const loading = load();
  answers.set(key, loading);
  loading.catch(() => { if (answers.get(key) === loading) answers.delete(key); });
  return loading;
}

/** Rows by a text of theirs, in the order they came. */
export function groupedBy<Row>(rows: readonly Row[], textOf: (row: Row) => string): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const text = textOf(row);
    const group = groups.get(text);
    if (group) group.push(row);
    else groups.set(text, [row]);
  }
  return groups;
}

const prepared = new WeakSet<object>();

/** The client's own way of doing it, looked up at each call so a test that watches the class still sees it. */
function original(client: object, name: keyof PgClient): (...args: unknown[]) => Promise<unknown> {
  const own = Object.hasOwn(client, name) ? (client as PgClient)[name] : undefined;
  return (...args) => ((own ?? (Object.getPrototypeOf(client) as PgClient)[name]) as (...given: unknown[]) => Promise<unknown>).apply(client, args);
}

async function forgetting<T>(answers: Answers, write: () => Promise<T>): Promise<T> {
  answers.clear();
  // Again at the end: a read that left while the write was on its way may have missed it.
  try { return await write(); } finally { answers.clear(); }
}

/** Teaches a client (a `pg` pool, or the PGlite of the tests) to answer from the operation in course. Outside one, nothing changes. */
export function answerRepeatedReads(client: object): void {
  if (prepared.has(client)) return;
  prepared.add(client);
  const target = client as PgClient;
  const query = original(client, "query");
  target.query = ((...args: unknown[]) => {
    const answers = asking.getStore();
    if (!answers) return query(...args);
    // pg: ({ text, rowMode }, values). PGlite: (text, values, { rowMode }).
    const [question, values, options] = args as [string | { text: string; rowMode?: unknown }, unknown, { rowMode?: unknown } | undefined];
    const text = typeof question === "string" ? question : question.text;
    if (!repeatable(text, typeof question === "string" ? options?.rowMode : question.rowMode)) return forgetting(answers, () => query(...args));
    const key = `${text}\n${JSON.stringify(values, asText)}`;
    const known = answers.get(key);
    if (known) return known;
    const answer = query(...args);
    answers.set(key, answer);
    // A question that failed may be asked again.
    answer.catch(() => { if (answers.get(key) === answer) answers.delete(key); });
    return answer;
  }) as AnyFunction;
  // A transaction speaks through its own connection (pg) or handle (PGlite), so its questions never come here.
  if (target.transaction) {
    const transaction = original(client, "transaction");
    target.transaction = ((...args: unknown[]) => {
      const answers = asking.getStore();
      return answers ? forgetting(answers, () => transaction(...args)) : transaction(...args);
    }) as AnyFunction;
  } else if (target.connect) {
    const connect = original(client, "connect");
    target.connect = (async (...args: unknown[]) => {
      const answers = asking.getStore();
      // With a callback it is the pool's own `query` taking a connection, not a transaction.
      if (!answers || args.length > 0) return connect(...args);
      const connection = await connect() as { release: (...args: unknown[]) => void };
      answers.clear();
      const release = connection.release;
      connection.release = (...rest) => { connection.release = release; answers.clear(); release.apply(connection, rest); };
      return connection;
    }) as AnyFunction;
  }
}
