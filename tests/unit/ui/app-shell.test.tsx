import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { registry } from "@/modules/registry";
import type { ShellNavItem } from "@/modules/registry/shell-nav";
import { SHELL_NAV_ITEMS, buildNavSections } from "@/ui/shell/nav-model";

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
  const items: ShellNavItem[] = registry.navItems.filter((item) => item.visible(profile)).map((item) => ({ key: item.key, href: item.href, label: { en: `EN ${item.key}`, es: `ES ${item.key}` }, icon: item.icon, order: item.order }));
  return { "business-1": items };
})();

function render(locale: "en" | "es", options: { platformAdmin?: boolean; only?: number } = {}) {
  search = locale === "es" ? "locale=es" : "";
  return renderToStaticMarkup(
    <AppShell identity={identity} businesses={(businesses as unknown[]).slice(0, options.only) as never} locale="en" signOutAction={(async () => { throw new Error("no"); }) as never} extraNav={extraNav} platformAdmin={options.platformAdmin}>
      <p>page body</p>
    </AppShell>,
  );
}

const navs = (html: string) => [...html.matchAll(/<nav class="(shell-tabbar|shell-sidebar-nav)" aria-label="([^"]+)"/g)].map((match) => [match[1], match[2]]);

describe("AppShell markup", () => {
  it("offers Upload only to who may change the books", () => {
    path = "/business/business-1/movements";
    expect(render("en")).toContain('href="/business/business-1/upload?locale=en"');
    path = "/business/business-2/movements";
    expect(render("en")).not.toContain("/business/business-2/upload");
    path = "/business/business-1/movements";
  });

  it("renders two navigation landmarks named Workspace, five tabs, one main and no style element", () => {
    const html = render("en");
    expect(navs(html)).toEqual([["shell-sidebar-nav", "Workspace"], ["shell-tabbar", "Workspace"]]);
    const bar = html.slice(html.indexOf('<nav class="shell-tabbar"'), html.indexOf("</nav>", html.indexOf('<nav class="shell-tabbar"')));
    expect(bar.match(/class="shell-tab"/g)).toHaveLength(5);
    expect(bar).toContain("Home");
    expect(bar).toContain(">To review<");
    expect(bar).toContain(">Upload<");
    expect(bar).toContain(">Purchases<");
    expect(bar).toContain(">More<");
    expect(html.match(/<main/g)).toHaveLength(1);
    expect(html).toContain('<main id="main"');
    expect(html).not.toContain("<style");
    expect(html).toContain("Skip to content");
  });

  it("puts every section that is not on the bar in the More dialog, with the account controls and no business", () => {
    const html = render("en");
    const dialog = html.slice(html.indexOf("<dialog"), html.indexOf("</dialog>"));
    const more = buildNavSections(SHELL_NAV_ITEMS, extraNav["business-1"]).filter((section) => !["home", "review", "purchases"].includes(section.id));
    expect(more.map((section) => section.id)).toEqual(["sales", "bank", "payroll", "tax", "reports", "settings"]);
    for (const section of more) {
      expect(dialog, section.id).toContain(`data-nav-key="${section.id}"`);
      expect(dialog).toContain(`href="/business/business-1${section.id === "settings" ? "/settings" : section.href}?locale=en"`);
    }
    expect(dialog).not.toContain("Closed Corner");
    expect(dialog).toContain("English");
    expect(dialog).toContain("Español");
    expect(dialog).toContain(">Sign out<");
    expect(dialog).toContain("ana@example.com");
    expect(dialog).toContain('aria-labelledby=');
  });

  it("opens only the businesses from the business name, and with one business the name is plain text", () => {
    const html = render("en");
    const second = html.slice(html.lastIndexOf("<dialog"), html.lastIndexOf("</dialog>"));
    expect(html).toContain('class="shell-business-button"');
    expect(second).toContain(">Switch business</h2>");
    expect(second).toContain("Harbour Bakes");
    expect(second).toContain("Closed Corner");
    expect(second).not.toContain("data-nav-key");
    const alone = render("en", { only: 1 });
    expect(alone).not.toContain("shell-business-button");
    expect(alone).toMatch(/<p class="shell-business-name shell-business-only">Harbour Bakes<\/p>/);
  });

  it("lists the nine sections in the sidebar with Upload above them, and Administration only for platform administrators", () => {
    const html = render("en");
    const sidebar = html.slice(html.indexOf('<nav class="shell-sidebar-nav"'), html.indexOf("</nav>", html.indexOf('<nav class="shell-sidebar-nav"')));
    expect([...sidebar.matchAll(/data-nav-key="([^"]+)"/g)].map((match) => match[1])).toEqual(["upload", "home", "review", "purchases", "sales", "bank", "payroll", "tax", "reports", "settings"]);
    expect(html).not.toContain("Administration");
    expect(render("en", { platformAdmin: true })).toContain("Administration");
  });

  it("draws the tabs of the open section, marks the page, and says a business is active nowhere", () => {
    const html = render("en");
    const tabs = html.slice(html.indexOf('<nav class="section-nav"'), html.indexOf("</nav>", html.indexOf('<nav class="section-nav"')));
    expect(tabs).toContain('aria-label="Bank"');
    expect(tabs).toMatch(/data-tab-key="movements"[^>]*aria-current="page"/);
    expect(tabs).toContain('data-tab-key="bank"');
    expect(html).not.toContain(">Active<");
    path = "/business/business-1/sales";
    expect(render("en")).not.toContain("section-nav");
    path = "/business/business-1/movements";
  });

  it("renders the same in Spanish with the Spanish labels and the language on every link", () => {
    const html = render("es");
    const bar = html.slice(html.indexOf('<nav class="shell-tabbar"'), html.indexOf("</nav>", html.indexOf('<nav class="shell-tabbar"')));
    expect(navs(html)).toEqual([["shell-sidebar-nav", "Espacio de trabajo"], ["shell-tabbar", "Espacio de trabajo"]]);
    expect(bar).toContain("Inicio");
    expect(bar).toContain("Subir");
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

  /** With no business open: the logo, the account and the page, and nothing that points at a business. */
  const expectBare = (html: string) => {
    expect(html).toContain('class="app-shell" data-bare=""');
    expect(navs(html)).toEqual([]);
    expect([...html.matchAll(/data-nav-key="([^"]+)"/g)].map((match) => match[1])).toEqual(["portfolio"]);
    expect(html).not.toContain("shell-business-button");
    // Only the language switch may keep the address it is on.
    for (const [link] of html.matchAll(/<a [^>]*href="\/business\/[^>]*>/g)) expect(link).toContain('lang="');
    expect(html).toMatch(/class="shell-brand" href="\/portfolio/);
    expect(html).toContain("shell-account-menu");
    expect(html).toContain("Sign out");
  };

  it("leaves only the logo, the account and the page when no business is open", () => {
    path = "/portfolio";
    const html = render("en");
    path = "/business/business-1/movements";
    expectBare(html);
    expect(render("en")).not.toContain("data-bare");
  });

  it("treats a business that is not active as no business open, and shows its status in the switcher of another", () => {
    path = "/business/business-2/movements";
    const html = render("en");
    path = "/business/business-1/movements";
    expectBare(html);
    expect(render("en")).toMatch(/business-option-disabled[^]*Closed Corner[^]*Inactive/);
  });
});
