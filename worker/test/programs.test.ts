import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { expect, it } from "vitest";
import { spawnHidden } from "../src/egress/codex-responder.ts";
import { realLlamaDeps } from "../src/model/llama-server.ts";
import { execHidden, launchHidden } from "../src/model/runtime.ts";
import { runProgram } from "../src/programs.ts";
import { blockedProgram } from "./support/processes.ts";

it("a program the system refuses to start is an answer, never an error thrown at the reader", async () => {
  const program = blockedProgram();
  const refused = expect.stringMatching(/^(EPERM|EACCES)$/);
  try {
    expect(await new Promise((done) => runProgram(program, [], {}, (error) => done(error)))).toMatchObject({ code: refused });
    await expect(execHidden(program, [], 1000)).rejects.toMatchObject({ code: refused });
    expect(await launchHidden(program, []).exited).toBe(-1);
    const engine = realLlamaDeps(tmpdir(), execHidden, "").start(program, [], {}, () => undefined);
    expect([engine.pid, await engine.exited]).toEqual([undefined, -1]);
    engine.kill();
    const options = { cwd: tmpdir(), input: "", timeoutMs: 1000, signal: new AbortController().signal };
    expect(await spawnHidden(program, [], options)).toMatchObject({ code: null, error: refused });
  } finally {
    rmSync(dirname(program), { recursive: true, force: true });
  }
});
