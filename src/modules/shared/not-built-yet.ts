/** Thrown by a repository slot whose owning task has not filled it yet. */
export class NotBuiltYet extends Error {
  readonly name = "NotBuiltYet";
  constructor(readonly slot: string) {
    super(`${slot} is not built yet`);
  }
}

/** A stand-in whose every property access throws `NotBuiltYet`, except the ones awaiting and logging need. */
export function notBuiltYet<T extends object>(slot: string): T {
  return new Proxy({} as T, {
    get(_target, property) {
      if (typeof property === "symbol" || property === "then" || property === "toJSON") return undefined;
      throw new NotBuiltYet(`${slot}.${property}`);
    },
  });
}
