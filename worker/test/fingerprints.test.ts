import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createModelWatch, FINGERPRINTS_FILE, partsOf, SHOWN_MS } from "../src/model/fingerprints.ts";

let dir: string;
let clock: number;
let changed: string[];
let events: string[];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lh-prints-"));
  clock = Date.parse("2026-12-24T10:00:00Z");
  changed = [];
  events = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const open = (files: string[], busy = () => false) =>
  createModelWatch({
    dataDir: join(dir, "data"),
    models: () => [{ name: "Invented", files }],
    log: { info: (event) => events.push(event), warn: (event) => events.push(event) },
    busy,
    onChange: (file) => changed.push(file),
    now: () => clock,
  });
const saved = async () => JSON.parse(await readFile(join(dir, "data", FINGERPRINTS_FILE), "utf8")).files;

it("writes each file down once and tells when it is another one, also after a restart", async () => {
  const file = join(dir, "a.gguf");
  await writeFile(file, "first");
  const watch = open([file]);
  await watch.check();
  expect(watch.notices()).toEqual([]);
  const first = (await saved())[file];
  expect(first).toMatchObject({ size: 5, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  // Another date and the same content: a copy put back. Nothing to tell.
  await utimes(file, new Date(clock), new Date(clock));
  await watch.check();
  expect(watch.notices()).toEqual([]);
  expect((await saved())[file].modifiedMs).toBe(clock);
  await watch.stop();

  await writeFile(file, "other");
  const later = open([file]);
  await later.check();
  expect(changed).toEqual([file]);
  expect(later.notices()).toEqual([{ name: "Invented", state: "changed", at: "2026-12-24T10:00:00.000Z" }]);
  later.loaded([file]);
  expect(later.notices()).toMatchObject([{ state: "tested" }]);
  await later.check();
  expect(changed).toHaveLength(1);
  await later.stop();
  const again = open([file]);
  await again.check();
  expect(again.notices()).toMatchObject([{ state: "tested" }]);
  clock += SHOWN_MS;
  expect(again.notices()).toEqual([]);
});

it("a missing file is told until it is back; a damaged list starts again", async () => {
  const file = join(dir, "b.gguf");
  const watch = open([file]);
  await watch.check();
  expect(watch.notices()).toEqual([{ name: "Invented", state: "missing", at: null }]);
  await writeFile(file, "back");
  await watch.check();
  expect(watch.notices()).toEqual([]);
  await writeFile(join(dir, "data", FINGERPRINTS_FILE), "{");
  const later = open([file]);
  await later.check();
  expect(events).toContain("fingerprints_file_invalid");
  expect(later.notices()).toEqual([]);
  expect(Object.keys(await saved())).toEqual([file]);
});

it("reads nothing while there is work, and stops at once when asked", async () => {
  const file = join(dir, "c.gguf");
  await writeFile(file, "waiting");
  const watch = open([file], () => true);
  const checking = watch.check();
  await new Promise((done) => setTimeout(done, 100));
  await watch.stop();
  await checking;
  await expect(saved()).rejects.toThrow();
});

it("knows every part of a split model", () => {
  expect(partsOf("x/m-00001-of-00003.gguf")).toEqual(["x/m-00001-of-00003.gguf", "x/m-00002-of-00003.gguf", "x/m-00003-of-00003.gguf"]);
  expect(partsOf("x/m.gguf")).toEqual(["x/m.gguf"]);
});
