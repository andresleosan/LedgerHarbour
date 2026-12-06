import { notBuiltYet } from "../shared/not-built-yet";
import type { AllocationReader, AllocationWriter } from "../registry/contract";

/** Stubs created by Task 0; Task 4 produces the real reader and writer over the `allocations` table. */
export function createAllocationReader(): AllocationReader {
  return notBuiltYet<AllocationReader>("allocationReader");
}

export function createAllocationWriter(): AllocationWriter {
  return notBuiltYet<AllocationWriter>("allocationWriter");
}
