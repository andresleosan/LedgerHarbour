import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { messages } from "../../../src/i18n/config";

let locale: string | null = null;
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(locale ? { locale } : {}),
  usePathname: () => "/business/b1/settings/danger-zone",
  useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }),
}));

const viewPath = "src/app/(app)/business/[businessId]/settings/danger-zone/DangerZoneView.tsx";
const { default: DangerZoneView } = await import("../../../src/app/(app)/business/[businessId]/settings/danger-zone/DangerZoneView");

const access = (patch: Record<string, unknown> = {}) => ({
  businessName: "Harbour Books", businessOpen: true, role: "owner_admin" as const,
  canEdit: true, canManagePeople: true, isOwner: true, ...patch,
});
const render = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(DangerZoneView, { businessId: "b1", access: access(), ...props }));

describe("danger zone view", () => {
  it("says only the LedgerHarbour team can pause, with no form, input or button", () => {
    locale = null;
    const html = render({});
    expect(html).toContain("Only the LedgerHarbour team can do it");
    // Only what is out of the ordinary is told: an open business carries no state.
    expect(html).not.toContain("lh-badge");
    expect(html).not.toContain(">Paused<");
    // The backup comes before anything about closing.
    expect(html.indexOf("Download everything")).toBeGreaterThan(0);
    expect(html.indexOf("Download everything")).toBeLessThan(html.indexOf("Pause or close the business"));
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
  });

  it("shows Paused for a paused business", () => {
    locale = null;
    expect(render({ access: access({ businessOpen: false }) })).toContain(">Paused<");
  });

  it("offers the archive only to the owner", () => {
    locale = null;
    expect(render({})).toContain('href="/api/businesses/b1/archive"');
    expect(render({ access: access({ isOwner: false, role: "general_admin" }) })).not.toContain("/archive");
    expect(render({ access: null })).not.toContain("/archive");
  });

  it("hides the status block when the role is unknown", () => {
    locale = null;
    const html = render({ access: null });
    expect(html).not.toContain("badge");
    expect(html).toContain("Only the LedgerHarbour team");
  });

  it("is written in Spanish too", () => {
    locale = "es";
    const html = render({});
    expect(html).toContain("Solo puede hacerlo el equipo de LedgerHarbour");
    expect(html).not.toContain("lh-badge");
    expect(render({ access: access({ businessOpen: false }) })).toContain(`>${messages.es.experience.members.danger.badgePaused}<`);
    expect(html).not.toContain("<button");
    locale = null;
  });

  it("makes no request of its own", () => {
    const source = readFileSync(viewPath, "utf8");
    expect(source).not.toContain("fetch(");
    expect(source).not.toContain("lifecycle");
  });
});
