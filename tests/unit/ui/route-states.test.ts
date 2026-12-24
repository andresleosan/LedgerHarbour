import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let locale: string | null = null;
let path = "/business/b1/movements";
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(locale ? { locale } : {}), usePathname: () => path }));

const { RouteError, RouteLoading, RouteNotFound } = await import("../../../src/ui/RouteStates");
const reset = () => {};

describe("route states", () => {
  it("announces loading in the page language", () => {
    locale = null;
    expect(renderToStaticMarkup(createElement(RouteLoading))).toMatch(/role="status"[^>]*>.*Loading…/);
    locale = "es";
    expect(renderToStaticMarkup(createElement(RouteLoading))).toContain("Cargando…");
  });

  it("shows an alert with a retry button in the page language", () => {
    locale = null;
    const english = renderToStaticMarkup(createElement(RouteError, { reset }));
    expect(english).toContain('role="alert"');
    expect(english).toContain(">Try again</button>");
    locale = "es";
    expect(renderToStaticMarkup(createElement(RouteError, { reset }))).toContain(">Reintentar</button>");
  });

  it("offers a way out of an error and of an address that is no page, to the business that is open", () => {
    locale = "es";
    path = "/business/b1/movements";
    expect(renderToStaticMarkup(createElement(RouteError, { reset }))).toContain('href="/business/b1?locale=es">Ir a Inicio</a>');
    const missing = renderToStaticMarkup(createElement(RouteNotFound));
    expect(missing).toMatch(/<h1[^>]*>No encontramos esta página<\/h1>/);
    expect(missing).toContain('href="/business/b1?locale=es"');
    path = "/nothing-here";
    locale = null;
    expect(renderToStaticMarkup(createElement(RouteNotFound))).toContain('href="/?locale=en"');
  });
});
