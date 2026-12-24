// Entry point of dist/lh-reader.mjs. Everything else is in main.ts and commands.ts.
import { CHILD_ARGUMENT } from "./documents/wire.ts";

// The same file is also the process that opens each document (documents/sandbox.ts): it never gets to main.
if (process.argv[2] === CHILD_ARGUMENT) await import("./documents/child.ts");
else {
  const { main } = await import("./main.ts");
  process.exitCode = await main(process.argv.slice(2));
}
