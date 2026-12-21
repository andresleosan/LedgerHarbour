// Entry point of dist/lh-reader.mjs. Everything else is in main.ts and commands.ts.
import { main } from "./main.ts";

process.exitCode = await main(process.argv.slice(2));
