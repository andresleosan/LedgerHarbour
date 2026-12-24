import { createServer, request, type Server } from "node:http";

/**
 * Chromium keeps a `Secure` cookie from http://127.0.0.1 and Safari does not, so nobody would ever be signed in. This stands
 * in front of a test server and takes that one word off its cookies. The app and its cookie do not change.
 */
export function withoutSecure(cookie: string): string {
  return cookie.replace(/;\s*secure(?=;|$)/gi, "");
}

export function plainCookies(from: number, to: number): Promise<Server> {
  const server = createServer((incoming, outgoing) => {
    const onward = request({ host: "127.0.0.1", port: to, path: incoming.url, method: incoming.method, headers: incoming.headers }, (answer) => {
      const headers = { ...answer.headers };
      if (headers["set-cookie"]) headers["set-cookie"] = headers["set-cookie"].map(withoutSecure);
      if (headers.location) headers.location = headers.location.replace(`http://127.0.0.1:${to}/`, `http://127.0.0.1:${from}/`);
      outgoing.writeHead(answer.statusCode ?? 502, headers);
      answer.pipe(outgoing);
    });
    onward.on("error", () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end(); });
    outgoing.on("close", () => onward.destroy());
    incoming.pipe(onward);
  });
  return new Promise((done, failed) => { server.once("error", failed); server.listen(from, "127.0.0.1", () => done(server)); });
}
