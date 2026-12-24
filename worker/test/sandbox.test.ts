import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { fitImage } from "../src/documents/image.ts";
import { loadPdf } from "../src/documents/pdf.ts";
import { childEnv, childProgram, withDocuments, type DocumentSession } from "../src/documents/sandbox.ts";
import { CHILD_ARGUMENT, decoder, encode } from "../src/documents/wire.ts";
import { processAlive } from "../src/state.ts";
import { UnreadableDocumentError, type LogFields } from "../src/types.ts";
import { childrenOf } from "./support/processes.ts";
import { endlessPdf, rawPdf } from "./support/pdfs.ts";

const plain = () => rawPdf("BT /F 12 Tf 40 700 Td (Invoice 2026-001 of 01/08/2026 for invented goods, total 1234.50 pounds) Tj ET");
const work = <T>(run: (session: DocumentSession) => Promise<T>, events: [string, LogFields | undefined][] = []) =>
  withDocuments({ warm: true, log: { info() {}, warn: (event, fields) => events.push([event, fields]) } }, run);
const children = () => childrenOf(process.pid, CHILD_ARGUMENT);
async function until(done: () => boolean, ms = 10_000) {
  for (const end = Date.now() + ms; !done(); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) throw new Error("too late");
}
const lefts: { kill(): void }[] = [];
afterEach(() => lefts.splice(0).forEach((left) => left.kill()));

it("reads and draws a document in a process of its own, gone with the job", async () => {
  const seen = await work(async () => {
    const [page] = await loadPdf(plain());
    const image = await page.render();
    return { text: page.text, png: image[0] === 0x89, pids: children() };
  });
  expect(seen).toMatchObject({ png: true, text: expect.stringContaining("2026-001") });
  expect(seen.pids.length).toBeGreaterThan(0);
  await until(() => !children().some((pid) => seen.pids.includes(pid)));
});

it("documents opened at once, in jobs or outside them, never mix", async () => {
  const numbered = (i: number) => rawPdf(`BT /F 12 Tf 40 ${700 - i * 40} Td (Invoice 2026-00${i} of 01/08/2026 for invented goods, total 1234.50 pounds) Tj ET`);
  const one = async (i: number) => {
    const [page] = await loadPdf(numbered(i));
    await new Promise((r) => setTimeout(r, (i % 3) * 30));
    return { text: page.text, image: Buffer.from(await page.render()).toString("base64") };
  };
  const alone = [];
  for (let i = 0; i < 6; i++) alone.push(await one(i));
  expect(new Set(alone.map(({ image }) => image)).size).toBe(6);
  expect(await Promise.all([0, 1, 2, 3, 4, 5].map(one))).toEqual(alone);
  expect(await Promise.all([0, 1, 2].map((i) => work(() => one(i))))).toEqual(alone.slice(0, 3));
}, 30_000);

it("a page that never ends is unreadable after 20 s, with the reader awake and nothing tried again", async () => {
  const events: [string, LogFields | undefined][] = [];
  let beats = 0;
  const beat = setInterval(() => beats++, 100);
  const started = Date.now();
  await work(async (session) => {
    const [page] = await loadPdf(endlessPdf());
    await expect(page.render()).rejects.toBeInstanceOf(UnreadableDocumentError);
    expect(session.failed).toBe("time");
    const again = Date.now();
    await expect(page.render()).rejects.toBeInstanceOf(UnreadableDocumentError);
    expect(Date.now() - again).toBeLessThan(200);
  }, events);
  clearInterval(beat);
  expect(Date.now() - started).toBeLessThan(30_000);
  expect(beats).toBeGreaterThan(120);
  expect(events).toEqual([["document_stopped", { failure: "time", ms: expect.any(Number) }]]);
}, 60_000);

it("a picture that would fill the memory ends its process, not the reader", async () => {
  // Two pictures of 95 million pixels in three colours: each under the declared limit, over 2 GB once drawn.
  const side = 9700;
  const picture = `/Type/XObject/Subtype/Image/Width ${side}/Height ${side}/ColorSpace/DeviceRGB/BitsPerComponent 8|` + "\0".repeat(side * side * 3);
  const file = rawPdf("q 595 0 0 400 0 0 cm /I Do /J Do Q", [picture, picture], "/XObject<</I 6 0 R/J 7 0 R>>");
  await work(async (session) => {
    const [page] = await loadPdf(file);
    await expect(page.render()).rejects.toBeInstanceOf(UnreadableDocumentError);
    expect(session.failed).toBe("ended");
  });
  // The next document has a process of its own.
  expect((await work(() => loadPdf(plain()))).length).toBe(1);
}, 60_000);

it("a process ended from outside is replaced once; the second time the document is unreadable", async () => {
  await work(async (session) => {
    const [page] = await loadPdf(endlessPdf());
    const drawing = page.render().catch((error: unknown) => error);
    const killed = new Set<number>();
    for (let i = 0; i < 2; i++) {
      await until(() => children().some((pid) => !killed.has(pid)));
      await new Promise((r) => setTimeout(r, 1500));
      for (const pid of children().filter((pid) => !killed.has(pid))) {
        process.kill(pid, "SIGKILL");
        killed.add(pid);
      }
      if (i === 0) expect(session.failed).toBeNull();
    }
    expect(await drawing).toBeInstanceOf(UnreadableDocumentError);
    expect(killed.size).toBe(2);
    expect(session.failed).toBe("ended");
  });
}, 60_000);

it("what declares too much is refused before it is opened", async () => {
  const huge = rawPdf("q /I Do Q", ["/Type/XObject/Subtype/Image/Width 20000/Height 20000/ColorSpace/DeviceGray/BitsPerComponent 8|x"], "/XObject<</I 6 0 R>>");
  const strokes = rawPdf("0 0 m 500 800 l S\n".repeat(1_500_000));
  const words = rawPdf("BT /F 1 Tf " + Array.from({ length: 21_000 }, (_, i) => `1 0 0 1 ${(i % 30) * 19} ${Math.floor(i / 30)} Tm (invented words) Tj `).join("") + "ET");
  await work(async (session) => {
    for (const file of [huge, strokes, words]) await expect(loadPdf(file)).rejects.toBeInstanceOf(UnreadableDocumentError);
    expect(session.failed).toBeNull();
  });
  const photo = createCanvas(64, 64).toBuffer("image/jpeg");
  const at = photo.indexOf(Buffer.from([0xff, 0xc0]));
  photo.writeUInt16BE(65_500, at + 5);
  photo.writeUInt16BE(65_500, at + 7);
  await expect(work(() => fitImage(photo))).rejects.toBeInstanceOf(UnreadableDocumentError);
  // In a job, what is not a picture never reaches the model's engine.
  await expect(work(() => fitImage(new Uint8Array([255, 216, 255, 217])))).rejects.toBeInstanceOf(UnreadableDocumentError);
  await expect(work(() => fitImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><image href="file:///C:/x.png"/></svg>')))).rejects.toBeInstanceOf(UnreadableDocumentError);
}, 60_000);

it("a job that is given up ends the process at once", async () => {
  const giveUp = new AbortController();
  const reason = new Error("lease lost");
  const started = Date.now();
  await work(async (session) => {
    session.follow(giveUp.signal);
    const [page] = await loadPdf(endlessPdf());
    const drawing = page.render();
    const [pid] = children();
    setTimeout(() => giveUp.abort(reason), 300);
    await expect(drawing).rejects.toBe(reason);
    expect(session.failed).toBeNull();
    await until(() => !processAlive(pid));
  });
  expect(Date.now() - started).toBeLessThan(15_000);
}, 30_000);

it("has no key, no user folder, no files but its own program, no programs and no network", () => {
  expect(Object.keys(childEnv({ SystemRoot: "C:\\Windows", PATH: "x", USERPROFILE: "x", HOME: "x", NODE_OPTIONS: "x", READER_TOKEN: "x" }))).toEqual([process.platform === "win32" ? "SystemRoot" : "LANG"]);
  const { args } = childProgram();
  expect(args).toContain("--permission");
  expect(args.join(" ")).not.toMatch(/--allow-(fs-write|child-process|wasi|net|inspector)/);
  const tried = `
    const out = {};
    const attempt = (name, run) => { try { run(); out[name] = "done"; } catch (error) { out[name] = error.code; } };
    attempt("read", () => require("node:fs").readFileSync(${JSON.stringify(import.meta.filename)}));
    attempt("list", () => require("node:fs").readdirSync(${JSON.stringify(process.cwd())} + "/.."));
    attempt("write", () => require("node:fs").writeFileSync("x.tmp", "x"));
    attempt("run", () => require("node:child_process").spawnSync(process.execPath, ["-v"]));
    console.log(JSON.stringify(out));`;
  const flags = args.slice(0, args.indexOf("--no-warnings") + 1);
  const out = execFileSync(process.execPath, [...flags, "-e", tried], { env: childEnv(), encoding: "utf8" });
  const denied = "ERR_ACCESS_DENIED";
  expect(JSON.parse(out)).toEqual({ read: denied, list: denied, write: denied, run: denied });
  expect(readFileSync(new URL("../src/documents/child.ts", import.meta.url), "utf8")).toContain("closeNetwork();");
});

it("goes when the reader dies, even in the middle of a page that never ends", async () => {
  // A stand-in for the reader: starts the process, gives it the endless page and is killed.
  const { entry, args } = childProgram();
  const file = Buffer.concat([...encode({ op: "open", pages: 20 }, endlessPdf()), ...encode({ op: "draw", page: 1, longSide: 1400 })]);
  const parent = spawn(
    process.execPath,
    ["-e", `const c = require("node:child_process").spawn(process.execPath, ${JSON.stringify(args)}, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
      c.stdin.write(Buffer.from(${JSON.stringify(file.toString("base64"))}, "base64")); console.log(c.pid);`],
    { stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
  );
  lefts.push(parent);
  const pid = Number(await new Promise<string>((done) => parent.stdout.once("data", (data: Buffer) => done(String(data)))));
  lefts.push({ kill: () => processAlive(pid) && process.kill(pid, "SIGKILL") });
  await new Promise((r) => setTimeout(r, 2_500));
  expect(processAlive(pid), entry).toBe(true);
  parent.kill("SIGKILL");
  await until(() => !processAlive(pid), 5_000);
}, 30_000);

it("a message larger than any page is refused before it is kept", () => {
  const read = decoder(() => undefined);
  const sizes = Buffer.alloc(8);
  sizes.writeUInt32BE(10, 0);
  sizes.writeUInt32BE(0xffffffff, 4);
  expect(() => read(sizes)).toThrow("too large");
});
