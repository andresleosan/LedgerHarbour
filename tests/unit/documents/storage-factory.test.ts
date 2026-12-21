import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { LocalPrivateStorage } from "../../../src/modules/documents/local-private-storage";
import { createStorageAdapter } from "../../../src/modules/documents/storage-factory";

describe("createStorageAdapter", () => {
  it("uses local storage by default", () => {
    expect(createStorageAdapter("local")).toBeInstanceOf(LocalPrivateStorage);
  });

  it("keeps files in storage/.private, or in LOCAL_STORAGE_DIR when it is set", () => {
    expect(new LocalPrivateStorage(undefined, {}).baseDirectory).toBe(resolve(process.cwd(), "storage", ".private"));
    const outside = resolve(tmpdir(), "ledgerharbour-dev-storage");
    expect(new LocalPrivateStorage(undefined, { LOCAL_STORAGE_DIR: outside }).baseDirectory).toBe(outside);
    expect(new LocalPrivateStorage(undefined, { LOCAL_STORAGE_DIR: "  " }).baseDirectory).toBe(resolve(process.cwd(), "storage", ".private"));
    // A root given by the caller wins.
    expect(new LocalPrivateStorage(outside, { LOCAL_STORAGE_DIR: resolve(tmpdir(), "elsewhere") }).baseDirectory).toBe(resolve(outside, "storage", ".private"));
  });

  it("rejects an unsupported storage mode", () => {
    expect(() => createStorageAdapter("s3" as never)).toThrow("Unsupported storage mode");
  });
});
