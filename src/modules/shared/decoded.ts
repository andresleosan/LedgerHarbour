/** A piece of the address, decoded; as it came when it is not validly encoded, so that it is simply not found. */
export function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
