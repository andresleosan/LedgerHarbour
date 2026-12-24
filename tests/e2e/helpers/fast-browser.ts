import type { Browser, BrowserContext, Page } from "@playwright/test";

const LIMIT = 15_000;
const waiting = new WeakSet<object>();

/**
 * Only in `pnpm test:e2e:fast`. The compiled app shows a page before React has attached its handlers, and a click in
 * that gap does nothing; `next dev` is so slow that the gap was never seen. Here goto and reload also wait until every
 * control on the page has its handlers. After the limit the test goes on and judges the page itself.
 */
function waitForHydration(page: Page): void {
  if (waiting.has(page)) return;
  waiting.add(page);
  const hydrated = async () => {
    try {
      await page.waitForFunction(
        () => [...document.querySelectorAll("button, input:not([type=hidden]), select, textarea")].every((control) => Object.keys(control).some((key) => key.startsWith("__reactProps"))),
        undefined, { timeout: LIMIT, polling: 25 },
      );
      // React marks the elements while it renders and commits a moment later: the page is ready when it has gone idle.
      await page.evaluate(() => new Promise<void>((done) => {
        // Safari has no requestIdleCallback.
        if (!window.requestIdleCallback) { setTimeout(done, 100); return; }
        requestIdleCallback(() => requestIdleCallback(() => done(), { timeout: 500 }), { timeout: 1_000 });
      }));
    } catch { /* the test judges the page */ }
  };
  // Windows sometimes refuses a socket on a loaded machine. A page that lost a script that way never gets its handlers: it is
  // loaded once more. Any other failed script is the app's, and stays failed.
  let lostScript = false;
  page.on("requestfailed", (request) => {
    if (!request.failure()?.errorText.includes("ERR_NO_BUFFER_SPACE")) return;
    // Kept in the test's report, where scripts/e2e-fast/run.ts looks for it.
    console.log(`ERR_NO_BUFFER_SPACE: ${request.resourceType()} ${new URL(request.url()).pathname}`);
    if (request.resourceType() === "script") lostScript = true;
  });
  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);
  const settled = async (load: () => ReturnType<Page["reload"]>) => {
    lostScript = false;
    let response = await load();
    if (lostScript) response = await load();
    await hydrated();
    return response;
  };
  page.goto = (...args) => settled(() => goto(...args));
  page.reload = (...args) => settled(() => reload(...args));
}

/**
 * The copy is compiled with NODE_ENV=development, so each page tries to open Next's hot-reload socket. `next start` neither
 * answers nor closes it: hundreds stay half open and Windows runs out of sockets (ERR_NO_BUFFER_SPACE). Only that one
 * address gets a socket that does nothing.
 */
async function withoutHotReload(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    window.WebSocket = new Proxy(window.WebSocket, {
      construct: (target, args) => String(args[0]).endsWith("/_next/webpack-hmr")
        ? Object.assign(new EventTarget(), { readyState: 0, send() {}, close() {} })
        : Reflect.construct(target, args) as object,
    });
  });
}

/** Covers every page of the worker, the ones opened in beforeAll hooks included. */
export function fastBrowser(browser: Browser): Browser {
  if (!process.env.LH_E2E_FAST_SERVERS || waiting.has(browser)) return browser;
  waiting.add(browser);
  const newContext = browser.newContext.bind(browser);
  const newPage = browser.newPage.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    // With JavaScript off nothing ever gets its handlers.
    if (args[0]?.javaScriptEnabled === false) return context;
    context.on("page", waitForHydration);
    await withoutHotReload(context);
    return context;
  };
  browser.newPage = async (...args) => {
    const page = await newPage(...args);
    waitForHydration(page);
    await withoutHotReload(page.context());
    return page;
  };
  return browser;
}
