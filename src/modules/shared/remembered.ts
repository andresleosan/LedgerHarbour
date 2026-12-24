/**
 * The same repository for the length of one read-only answer: a question already asked, with the same arguments, is
 * answered from memory. A list of fifty rows that each ask for the business, its open year or its invoices asks once.
 * Never for something that writes: what it wrote would not be seen.
 */
export function remembered<Repository extends object>(repository: Repository): Repository {
  const answers = new Map<string, unknown>();
  return new Proxy(repository, {
    get(target, name) {
      const member = Reflect.get(target, name, target) as unknown;
      if (typeof member !== "function") return member;
      return (...given: unknown[]) => {
        const key = `${String(name)}:${JSON.stringify(given)}`;
        if (!answers.has(key)) answers.set(key, member.apply(target, given));
        return answers.get(key);
      };
    },
  });
}
