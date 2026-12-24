import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { plainCookies, withoutSecure } from "../../../scripts/e2e-fast/plain-cookies";

const open: { close(): unknown }[] = [];
afterEach(() => { for (const server of open.splice(0)) server.close(); });

describe("the test server's cookies for Safari's engine", () => {
  it("lose the word Secure and nothing else", async () => {
    expect(withoutSecure("session=Secure1; Path=/; HttpOnly; Secure; SameSite=Lax")).toBe("session=Secure1; Path=/; HttpOnly; SameSite=Lax");
    const app = createServer((request, response) => {
      response.writeHead(307, { "set-cookie": "a=1; Secure; HttpOnly", location: `http://127.0.0.1:${(app.address() as AddressInfo).port}/next` });
      response.end(request.headers.host);
    });
    await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
    const spare = createServer();
    await new Promise<void>((done) => spare.listen(0, "127.0.0.1", done));
    const from = (spare.address() as AddressInfo).port;
    await new Promise((done) => spare.close(done));
    open.push(app, await plainCookies(from, (app.address() as AddressInfo).port));
    const answer = await fetch(`http://127.0.0.1:${from}/`, { redirect: "manual" });
    expect(answer.headers.get("set-cookie")).toBe("a=1; HttpOnly");
    expect(answer.headers.get("location")).toBe(`http://127.0.0.1:${from}/next`);
    // The app compares the visitor's host with the page's origin.
    expect(await answer.text()).toBe(`127.0.0.1:${from}`);
  });
});
