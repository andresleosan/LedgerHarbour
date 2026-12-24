import type { PGlite } from "@electric-sql/pglite";

/** One question to the database, as the app sent it. */
export interface Asked { sql: string; rows: number }

export interface DatabaseMeter {
  asked: Asked[];
  /** Milliseconds PGlite itself worked: in production that is another machine. */
  databaseMs: number;
  /** Each question waits this long first, as over a network; the ones asked together wait together, up to ten at a time. */
  delayMs: number;
  reset(): void;
}

/** The database behind each DATABASE_URL, for the pools the app opens. */
const databases = new Map<string, { client: PGlite; meter: DatabaseMeter }>();

export function serveDatabase(url: string, client: PGlite): DatabaseMeter {
  const meter: DatabaseMeter = { asked: [], databaseMs: 0, delayMs: 0, reset() { meter.asked = []; meter.databaseMs = 0; } };
  databases.set(url, { client, meter });
  return meter;
}

const until = (time: number) => new Promise<void>((done) => {
  const look = () => (performance.now() >= time ? done() : setImmediate(look));
  look();
});

/** Places for `size` at a time; the rest wait their turn. */
function places(size: number) {
  let taken = 0;
  const waiting: Array<() => void> = [];
  return {
    async take() { if (taken < size) taken += 1; else await new Promise<void>((next) => waiting.push(next)); },
    leave() { const next = waiting.shift(); if (next) next(); else taken -= 1; },
  };
}

const asItCame = (value: string) => value;
/** Dates and times reach drizzle as text, as its own PGlite driver asks. */
const PARSERS = Object.fromEntries([1082, 1114, 1184, 1186, 1231, 1115, 1185, 1187, 1182].map((type) => [type, asItCame]));

type Question = string | { text: string; rowMode?: "array" };

/**
 * `pg`'s Pool over a PGlite of the test, so the app runs exactly as in production (`PERSISTENCE_MODE=postgres` with a
 * DATABASE_URL) and what it asks is counted. PGlite has one connection: a transaction holds the others back meanwhile.
 */
export class MeteredPool {
  private readonly connections = places(10);
  private readonly database: { client: PGlite; meter: DatabaseMeter };
  /** Taken by a transaction for its whole length, and by any other question for its own. */
  private readonly turn = places(1);

  constructor(options: { connectionString?: string }) {
    const database = databases.get(options.connectionString ?? "");
    if (!database) throw new Error(`No test database is served at ${options.connectionString}`);
    this.database = database;
  }

  private async ask(question: Question, values: unknown[] | undefined, alone: boolean) {
    const { client, meter } = this.database;
    const text = typeof question === "string" ? question : question.text;
    if (meter.delayMs > 0) await until(performance.now() + meter.delayMs);
    if (!alone) await this.turn.take();
    const started = performance.now();
    try {
      const result = await client.query(text, values, { rowMode: typeof question === "string" ? "object" : question.rowMode ?? "object", parsers: PARSERS });
      meter.asked.push({ sql: text, rows: result.rows.length });
      return { ...result, rowCount: result.affectedRows ?? result.rows.length };
    } finally {
      meter.databaseMs += performance.now() - started;
      if (!alone) this.turn.leave();
    }
  }

  async query(question: Question, values?: unknown[]) {
    await this.connections.take();
    try { return await this.ask(question, values, false); } finally { this.connections.leave(); }
  }

  async connect() {
    await this.connections.take();
    await this.turn.take();
    return {
      query: (question: Question, values?: unknown[]) => this.ask(question, values, true),
      release: () => { this.turn.leave(); this.connections.leave(); },
    };
  }

  /** It never loses a connection. */
  on() { return this; }

  async end() {}
}
