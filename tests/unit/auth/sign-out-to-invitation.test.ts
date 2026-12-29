import { beforeEach, expect, it, vi } from "vitest";

const clear = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/modules/auth/session", () => ({ clearCurrentIdentity: clear }));
vi.mock("next/navigation", () => ({ redirect: (target: string) => { throw new Error(`to ${target}`); } }));

const { signOutToInvitationAction } = await import("@/app/onboarding/actions");
const goesTo = (token: unknown, locale = "en") => signOutToInvitationAction(token as string, locale).then(() => "", (error: Error) => error.message.slice(3));
const TOKEN = "aB1-_".repeat(5);

beforeEach(() => clear.mockClear());

it("signs out and comes back to the same invitation in the same language", async () => {
  expect(await goesTo(TOKEN, "es")).toBe(`/login?next=${encodeURIComponent(`/invitations/accept?token=${TOKEN}`)}&locale=es`);
  expect(clear).toHaveBeenCalledOnce();
});

it("carries nothing that is not shaped like a token, so it cannot lead anywhere else", async () => {
  const bad = ["", "short", "x".repeat(201), `${TOKEN}&next=/admin`, `${TOKEN}/../admin`, "https://evil.example/aaaaaaaaaaaa", "//evil.example/aaaaaaaaaaaaaa", `${TOKEN}\n`, `${TOKEN}%0a`, null, undefined, { token: TOKEN }, [TOKEN]];
  for (const token of bad) expect(await goesTo(token), String(token)).toBe("/login?locale=en");
  expect(clear).toHaveBeenCalledTimes(bad.length);
  expect(await goesTo(TOKEN, "//evil.example")).toMatch(/&locale=en$/);
});
