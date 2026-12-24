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

export interface Batch {
  /** The readers for one more invoice, and what to call when it is over. */
  join(): { readers: ReaderPair; leave(): void };
}
export interface BatchOptions {
  /** Called after each turn, with that model on the card and nobody using it: whoever cannot wait goes in here. Must not throw. */
  between?(loaded: ReaderRole): Promise<void>;
  sleep?(ms: number): Promise<void>;
}
interface Turn {
  role: ReaderRole;
  run(): Promise<void>;
}

export function createBatch(pair: ReaderPair, options: BatchOptions = {}): Batch {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const waiting: Turn[] = [];
  let members = 0;
  let loaded: ReaderRole | null = null;
  let running = false;
  let wake: () => void = () => undefined;

  /** The next turn: whoever wants the loaded model, or whoever is first once nobody else may still ask for it. */
  async function next(): Promise<Turn | null> {
    const patience = sleep(BATCH_PATIENCE_MS).then(() => true);
    for (let tired = false; ; ) {
      const at = loaded === null ? 0 : waiting.findIndex((turn) => turn.role === loaded);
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
        loaded = turn.role;
        await turn.run();
        await options.between?.(loaded);
      }
    } finally {
      running = false;
    }
  }

  return {
    join() {
      members++;
      let here = true;
      const readers: ReaderPair = {
        nameOf: (role) => pair.nameOf(role),
        order: () => pair.order(),
        use<T>(role: ReaderRole, work: (llm: LlmClient) => Promise<T>, signal?: AbortSignal) {
          // The turn is given by whichever invoice was running: what belongs to this one goes with it.
          const own = AsyncLocalStorage.snapshot();
          return new Promise<T>((done, fail) => {
            const turn: Turn = {
              role,
              // A failure is this invoice's own: the batch goes on.
              run: async () => {
                signal?.removeEventListener("abort", stop);
                await own(() => pair.use(role, work, signal)).then(done, fail);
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
        },
      };
      return {
        readers,
        leave() {
          if (here) members--;
          here = false;
          wake();
        },
      };
    },
  };
}
