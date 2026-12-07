type GlobalState = typeof globalThis & { [key: symbol]: unknown };

/**
 * One memory repository per process, kept on `globalThis` like the money and bank ones: the development server
 * bundles each route on its own, and a repository made per bundle would not see what another route saved.
 */
export function sharedMemory<T>(name: string, create: () => T): T {
  const key = Symbol.for(`ledgerharbour.ss.memoryRepository.${name}`);
  const state = globalThis as GlobalState;
  const existing = state[key] as T | undefined;
  if (existing) return existing;
  const created = create();
  Object.defineProperty(state, key, { configurable: false, enumerable: false, writable: false, value: created });
  return created;
}
