import { AsyncLocalStorage } from "node:async_hooks";
import type { LlmClient } from "../types.ts";
import type { ReaderPair, ReaderRole } from "./types.ts";

// Several invoices read at once, taking turns at the card. Each one goes through its own reading, with its own lease, and
// asks for a model whenever it needs it; whoever asks for the one that is loaded goes first, and it only changes when no
// invoice of the batch wants it any more. Three invoices then cost two or three changes of model instead of three to six
// (a change is some 11 s, and it was 41 % of the time of an invoice). What is read does not depend on it: a reading is the
// same whichever model starts (see readBoth), and two are never on the card at once.

/** How long the card waits idle for an invoice of the batch that is busy elsewhere (its file, the comparison) before the model changes. */
export const BATCH_PATIENCE_MS = 1_500;

/** What the main reader is asked besides the invoices, with what it takes to answer. */
export type Question = <T>(work: () => Promise<T>, signal?: AbortSignal) => Promise<T>;
export interface Batch {
  /** One more invoice, or one question: its readers, or its turn with the main one, and what to call when it is over. */
  join(): { readers: ReaderPair; ask(urgent: boolean): Question; leave(): void };
}
export interface BatchOptions {
  /**
   * Called after each turn that had its model, with nobody using the card: whoever is waiting outside may join here.
   * `answers`: the main reader loaded the last time it was wanted, so a question can be answered. Must not throw.
   */
  between?(answers: boolean): Promise<void>;
  sleep?(ms: number): Promise<void>;
}
interface Turn {
  role: ReaderRole;
  /** Somebody is looking at the screen: it goes before the invoices, even if the model has to change for it. */
  urgent: boolean;
  /** Whether its model was on the card, whatever came of the work. */
  run(): Promise<boolean>;
}

export function createBatch(pair: ReaderPair, options: BatchOptions = {}): Batch {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const waiting: Turn[] = [];
  let members = 0;
  let loaded: ReaderRole | null = null;
  let running = false;
  let answers = true;
  let wake: () => void = () => undefined;

  /** The next turn: what is urgent, whoever wants the loaded model, or whoever is first once nobody else may still ask for it. */
  async function next(): Promise<Turn | null> {
    const patience = sleep(BATCH_PATIENCE_MS).then(() => true);
    for (let tired = false; ; ) {
      const urgent = waiting.findIndex((turn) => turn.urgent);
      // Before the first turn the card may already have one of them. A photo that leaves asks for the main one all the same.
      const at = urgent >= 0 ? urgent : waiting.findIndex((turn) => turn.role === (loaded ?? pair.order()[0]));
      if (at >= 0 && waiting.length) return waiting.splice(at, 1)[0];
      if (!waiting.length) return null;
      if (tired || waiting.length >= members) return waiting.shift()!;
      tired = await Promise.race([patience, new Promise<false>((done) => (wake = () => done(false)))]);
    }
  }
  async function pump() {
    if (running) return;
    running = true;
    try {
      for (let turn = await next(); turn; turn = await next()) {
        const ran = await turn.run();
        loaded = ran ? turn.role : null;
        if (turn.role === "first") answers = ran;
        // A model that did not load asks for nothing more: it would only spend another job's attempt.
        if (ran) await options.between?.(answers);
      }
    } finally {
      running = false;
    }
    // Asked for while it was ending.
    if (waiting.length) void pump();
  }

  return {
    join() {
      members++;
      let here = true;
      const take = <T>(role: ReaderRole, work: (llm: LlmClient) => Promise<T>, signal: AbortSignal | undefined, urgent: boolean) => {
        // The turn is given by whichever invoice was running: what belongs to this one goes with it.
        const own = AsyncLocalStorage.snapshot();
        return new Promise<T>((done, fail) => {
          const turn: Turn = {
            role,
            urgent,
            // A failure is this invoice's own: the batch goes on.
            run: async () => {
              signal?.removeEventListener("abort", stop);
              let ran = false;
              const mine = (llm: LlmClient) => ((ran = true), work(llm));
              await own(() => pair.use(role, mine, signal)).then(done, fail);
              return ran;
            },
          };
          const stop = () => {
            const at = waiting.indexOf(turn);
            if (at >= 0) waiting.splice(at, 1);
            fail(signal!.reason as Error);
            wake();
          };
          if (signal?.aborted) return fail(signal.reason as Error);
          signal?.addEventListener("abort", stop, { once: true });
          waiting.push(turn);
          wake();
          void pump();
        });
      };
      return {
        readers: {
          nameOf: (role) => pair.nameOf(role),
          order: () => pair.order(),
          use: (role, work, signal) => take(role, work, signal, false),
        },
        ask: (urgent) => (work, signal) => take("first", work, signal, urgent),
        leave() {
          if (here) members--;
          here = false;
          wake();
        },
      };
    },
  };
}
