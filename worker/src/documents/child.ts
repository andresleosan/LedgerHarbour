// The process that opens documents: one per job, with no network, no files but its own program, no credentials and a
// limit of time and memory. It answers its parent through its pipes, one request at a time, and ends when they close.
import { Socket as DatagramSocket } from "node:dgram";
import { Socket } from "node:net";
import { Worker } from "node:worker_threads";
import { fit, halves, sharpnessOf } from "./draw-image.ts";
import { openPdf, type OpenPdf } from "./draw-pdf.ts";
import { MAX_PROCESS_BYTES, STEP_MS } from "./limits.ts";
import { CHILD_ARGUMENT, decoder, encode, type Reply, type Request } from "./wire.ts";

/**
 * Drawing keeps the main thread busy, so another one watches: the memory of the whole process, a step that never ends,
 * and a parent that is gone. The parent has its own clock; this one is for when nobody is left to stop us.
 * Time is counted in ticks, so the hours a PC sleeps do not count.
 */
const WATCH = `
const { workerData } = require("node:worker_threads");
const busy = new Int32Array(workerData.shared);
const parent = process.ppid;
const gone = () => { try { process.kill(parent, 0); return process.ppid !== parent; } catch (error) { return error.code === "ESRCH"; } };
let ticks = 0, looks = 0;
setInterval(() => {
  ticks = Atomics.load(busy, 0) ? ticks + 1 : 0;
  if (process.memoryUsage.rss() > workerData.bytes || ticks * 20 > workerData.ms || (++looks % 50 === 0 && gone())) process.kill(process.pid, "SIGKILL");
}, 20);
`;

/** Node 24 cannot forbid the network with its permissions (later ones do): nothing here may open a connection. */
function closeNetwork() {
  const refuse = () => {
    throw new Error("no network");
  };
  Socket.prototype.connect = refuse as never;
  DatagramSocket.prototype.bind = refuse as never;
  DatagramSocket.prototype.send = refuse as never;
  globalThis.fetch = refuse as never;
  globalThis.WebSocket = refuse as never;
}

function serve() {
  // A library that prints would break the messages.
  for (const name of ["log", "info", "warn", "error", "debug", "trace"] as const) console[name] = () => undefined;
  closeNetwork();
  const shared = new SharedArrayBuffer(4);
  const busy = new Int32Array(shared);
  new Worker(WATCH, { eval: true, workerData: { shared, bytes: MAX_PROCESS_BYTES, ms: STEP_MS * 1.5 } });

  const send = (reply: Reply, body?: Uint8Array) => {
    for (const part of encode(reply, body)) process.stdout.write(part);
  };
  const picture = (image: Buffer | null) => send({ ok: true, parts: image ? [image.length] : [] }, image ?? undefined);
  let pdf: OpenPdf | null = null;
  async function answer(request: Request, body: Buffer) {
    switch (request.op) {
      case "open":
        await pdf?.close();
        pdf = null;
        pdf = await openPdf(body, request.pages);
        return send({ ok: true, value: pdf.pages });
      case "draw":
        if (!pdf) throw new Error("nothing open");
        return picture(await pdf.draw(request.page, request.longSide));
      case "fit":
        return picture(await fit(body, request.longSide));
      case "halves": {
        const parts = await halves(body, request.cutInto);
        return send({ ok: true, parts: parts?.map((part) => part.length) ?? [] }, parts ? Buffer.concat(parts) : undefined);
      }
      case "sharpness":
        return send({ ok: true, value: await sharpnessOf(body) });
    }
  }
  let queue = Promise.resolve();
  const read = decoder((head, body) => {
    queue = queue.then(async () => {
      Atomics.store(busy, 0, 1);
      // Why it could not be read never leaves: it could quote the document.
      await answer(head as Request, body).catch(() => send({ ok: false }));
      Atomics.store(busy, 0, 0);
    });
  });
  process.stdin.on("data", read);
  process.stdin.on("end", () => process.exit(0));
  process.stdin.on("error", () => process.exit(0));
  process.stdout.on("error", () => process.exit(0));
  process.on("uncaughtException", () => process.exit(1));
  // The PDF library leaves some behind for damaged files; what matters fails where it is awaited.
  process.on("unhandledRejection", () => undefined);
  send({ ready: true });
}

if (process.argv[2] === CHILD_ARGUMENT) serve();
