import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { registry } from "@/modules/registry";
import type { ShellNavItem } from "@/modules/registry/shell-nav";
import { SHELL_NAV_ITEMS, buildNavModel } from "@/ui/shell/nav-model";

let search = "";
let path = "/business/business-1/movements";
vi.mock("next/navigation", () => ({
  usePathname: () => path,
  useSearchParams: () => new URLSearchParams(search),
}));

const { default: AppShell } = await import("@/ui/AppShell");

const identity = { providerUserId: "u1", email: "ana@example.com", displayName: "Ana Example", emailVerified: true };
const businesses = [
  { id: "business-1", name: "Harbour Bakes", isActive: true, role: "owner_admin" },
  { id: "business-2", name: "Closed Corner", isActive: false, role: "viewer" },
] as never;
const extraNav = (() => {
  const profile = { gst: { registered: true }, employer: true } as never;
  let mobileLeft = 5;
  const items: ShellNavItem[] = registry.navItems.filter((item) => item.visible(profile)).map((item) => {
    const mobile = item.mobile && mobileLeft > 0;
    if (mobile) mobileLeft -= 1;
    return { key: item.key, href: item.href, label: { en: `EN ${item.key}`, es: `ES ${item.key}` }, icon: item.icon, order: item.order, mobile };
  });
  return { "business-1": items };
})();

function render(locale: "en" | "es", options: { platformAdmin?: boolean } = {}) {
  search = locale === "es" ? "locale=es" : "";
  return renderToStaticMarkup(
    <AppShell identity={identity} businesses={businesses} locale="en" signOutAction={(async () => { throw new Error("no"); }) as never} extraNav={extraNav} platformAdmin={options.platformAdmin}>
      <p>page body</p>
    </AppShell>,
  );
}

const navs = (html: string) => [...html.matchAll(/<nav class="(shell-tabbar|shell-sidebar-nav)" aria-label="([^"]+)"/g)].map((match) => [match[1], match[2]]);

describe("AppShell markup", () => {
  it("renders two navigation landmarks named Workspace, five tabs, one main and no style element", () => {
    const html = render("en");
    expect(navs(html)).toEqual([["shell-sidebar-nav", "Workspace"], ["shell-tabbar", "Workspace"]]);
    const bar = html.slice(html.indexOf('<nav class="shell-tabbar"'), html.indexOf("</nav>", html.indexOf('<nav class="shell-tabbar"')));
    expect(bar.match(/class="shell-tab"/g)).toHaveLength(5);
    expect(bar).toContain("Home");
    expect(bar).toContain(">EN inbox<");
    expect(bar).toContain(">Upload<");
    expect(bar).toContain(">EN calendar<");
    expect(bar).toContain(">More<");
    expect(html.match(/<main/g)).toHaveLength(1);
    expect(html).toContain('<main id="main"');
    expect(html).not.toContain("<style");
    expect(html).toContain("Skip to content");
  });

  it("puts every destination that is not a tab in the More dialog, with the business names and the account controls", () => {
    const html = render("en");
    const dialog = html.slice(html.indexOf("<dialog"), html.indexOf("</dialog>"));
    const model = buildNavModel(SHELL_NAV_ITEMS, extraNav["business-1"]);
    const tabKeys = new Set(model.tabs.map((item) => item.key));
    for (const item of model.all.filter((entry) => !tabKeys.has(entry.key))) {
      expect(dialog, item.key).toContain(`data-nav-key="${item.key}"`);
      expect(dialog).toContain(`href="/business/business-1${item.href}?locale=en"`);
    }
    expect(dialog).toContain("Harbour Bakes");
    expect(dialog).toContain("Closed Corner");
    expect(dialog).toContain("English");
    expect(dialog).toContain("Español");
    expect(dialog).toContain(">Sign out<");
    expect(dialog).toContain("ana@example.com");
    expect(dialog).toContain('aria-labelledby=');
  });

  it("lists every destination in the sidebar, grouped, with Administration only for platform administrators", () => {
    const html = render("en");
    const sidebar = html.slice(html.indexOf('<nav class="shell-sidebar-nav"'), html.indexOf("</nav>", html.indexOf('<nav class="shell-sidebar-nav"')));
    for (const heading of ["Day to day", "Money in and out", "Tax and year", "Books and reports", "Your business", "Account"]) expect(sidebar).toContain(heading);
    expect(sidebar).not.toContain("Administration");
    expect(render("en", { platformAdmin: true })).toContain("Administration");
  });

  it("renders the same in Spanish with the Spanish labels and the language on every link", () => {
    const html = render("es");
    const bar = html.slice(html.indexOf('<nav class="shell-tabbar"'), html.indexOf("</nav>", html.indexOf('<nav class="shell-tabbar"')));
    expect(navs(html)).toEqual([["shell-sidebar-nav", "Espacio de trabajo"], ["shell-tabbar", "Espacio de trabajo"]]);
    expect(bar).toContain("Inicio");
    expect(bar).toContain("Cargar");
    expect(bar).toContain(">Más<");
    expect(html).toContain("Saltar al contenido");
    expect(html).toContain("Cerrar sesión");
    // Every link into the business keeps Spanish; the only English link on the page is the language switcher's own.
    const english = [...html.matchAll(/<a [^>]*href="\/business\/business-1[^"]*\?locale=en"[^>]*>/g)].map((match) => match[0]);
    expect(english.length).toBeGreaterThan(0);
    for (const link of english) expect(link).toContain('lang="en"');
  });

  it("carries only the locale on navigation links, never a filter of the page the user is on", () => {
    path = "/business/business-1/sales";
    search = "locale=es&tab=takings&from=2026-04-01&to=2026-06-30";
    const html = renderToStaticMarkup(
      <AppShell identity={identity} businesses={businesses} locale="en" signOutAction={(async () => { throw new Error("no"); }) as never} extraNav={extraNav}><p /></AppShell>,
    );
    path = "/business/business-1/movements";
    const hrefs = [...html.matchAll(/data-nav-key="[^"]+"[^>]*href="([^"]+)"|href="([^"]+)"[^>]*data-nav-key="[^"]+"/g)].map((match) => match[1] ?? match[2]);
    expect(hrefs.length).toBeGreaterThan(10);
    for (const href of hrefs) {
      expect(href).not.toMatch(/tab=|from=|to=/);
      expect(href).toMatch(/\?locale=es$/);
    }
  });

  it("shows only Portfolio and More when no business is open, and points no tab at a business", () => {
    path = "/portfolio";
    const html = render("en");
    path = "/business/business-1/movements";
    const bar = html.slice(html.indexOf('<nav class="shell-tabbar"'), html.indexOf("</nav>", html.indexOf('<nav class="shell-tabbar"')));
    expect(bar.match(/class="shell-tab"/g)).toHaveLength(2);
    expect(bar).not.toContain("/business/");
    expect(html).toContain("Choose a business to see its pages");
  });

  it("treats a business that is not active as no business open, and shows its status in the switcher", () => {
    path = "/business/business-2/movements";
    const html = render("en");
    path = "/business/business-1/movements";
    const bar = html.slice(html.indexOf('<nav class="shell-tabbar"'), html.indexOf("</nav>", html.indexOf('<nav class="shell-tabbar"')));
    expect(bar.match(/class="shell-tab"/g)).toHaveLength(2);
    expect(bar).not.toContain("/business/");
    expect(html).toContain("Choose a business to see its pages");
    expect(html).not.toContain('data-nav-key="movements"');
    expect(html).toMatch(/business-option-disabled[^]*Closed Corner[^]*Inactive/);
    expect(html).toContain("Choose a business</span>");
  });
});
