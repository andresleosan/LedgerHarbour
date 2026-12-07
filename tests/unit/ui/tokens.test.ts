import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const STYLES = join(process.cwd(), "src/ui/styles");
const tokens = readFileSync(join(STYLES, "tokens.css"), "utf8");

function token(name: string): string {
  const match = new RegExp(`--lh-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(tokens);
  if (!match) throw new Error(`token ${name} is not a hex colour`);
  return match[1];
}
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255).map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(foreground: string, background: string): number {
  const [a, b] = [luminance(token(foreground)), luminance(token(background))];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe("design tokens", () => {
  const TEXT_PAIRS: Array<[string, string]> = [
    ["ink", "surface"], ["ink", "bg"], ["ink-muted", "surface"], ["ink-muted", "bg"], ["ink-muted", "surface-sunken"],
    ["ink-inverse", "ink"], ["ink-inverse", "brand"], ["ink-inverse", "danger"], ["ink-inverse", "danger-strong"], ["ink-inverse", "brand-strong"],
    ["brand", "surface"], ["brand", "bg"], ["brand-strong", "surface"], ["brand-strong", "brand-soft"], ["ink", "brand-soft"],
    ["danger", "surface"], ["danger", "danger-soft"], ["danger-strong", "surface"], ["danger-strong", "danger-soft"],
    ["warning-ink", "warning-soft"], ["ink", "surface-sunken"], ["brand-soft", "ink"],
  ];
  it.each(TEXT_PAIRS)("%s on %s is at least 4.5:1", (foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the control border at 3:1 or more on the surface and the page ground", () => {
    expect(contrast("border-control", "surface")).toBeGreaterThanOrEqual(3);
    expect(contrast("border-control", "bg")).toBeGreaterThanOrEqual(3);
  });

  it("keeps the focus rings visible on their grounds", () => {
    expect(contrast("focus", "surface")).toBeGreaterThanOrEqual(3);
    expect(contrast("focus", "bg")).toBeGreaterThanOrEqual(3);
    expect(contrast("focus-inverse", "ink")).toBeGreaterThanOrEqual(3);
  });

  it("has no font size under 12 px in any of the six style files", () => {
    for (const file of readdirSync(STYLES).filter((name) => name.endsWith(".css"))) {
      const css = readFileSync(join(STYLES, file), "utf8");
      for (const match of css.matchAll(/font-size:\s*([\d.]+)(rem|px)/g)) {
        const px = match[2] === "rem" ? Number(match[1]) * 16 : Number(match[1]);
        expect(px, `${file}: ${match[0]}`).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it("has exactly the six style files", () => {
    expect(readdirSync(STYLES).sort()).toEqual(["base.css", "legacy.css", "platform.css", "primitives.css", "shell.css", "tokens.css"]);
  });
});
