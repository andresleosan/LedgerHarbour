import { copyFileSync } from "node:fs";
copyFileSync(
  new URL("../../src/modules/worker/contract.ts", import.meta.url),
  new URL("../src/contract.ts", import.meta.url),
);
