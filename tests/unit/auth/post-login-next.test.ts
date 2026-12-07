import { describe, expect, it } from "vitest";

import { resolveNextPath } from "../../../src/modules/auth/post-login-next";

describe("resolveNextPath", () => {
  it("accepts the invitation page with its token", () => {
    expect(resolveNextPath("/invitations/accept?token=abc")).toBe("/invitations/accept?token=abc");
    expect(resolveNextPath("/invitations/accept")).toBe("/invitations/accept");
  });

  it.each([
    ["a protocol-relative address", "//evil.example/invitations/accept"],
    ["an absolute address", "https://evil.example"],
    ["a page that is not on the list", "/portfolio"],
    ["a path that walks out of the page", "/invitations/accept/../admin"],
    ["an encoded walk", "/invitations/accept%2f..%2fadmin"],
    ["a longer path", "/invitations/accept/extra"],
    ["a backslash", "/invitations\\accept"],
    ["a control character", "/invitations/accept\n?token=abc"],
    ["a tab", "/invitations/accept\t"],
    ["an empty string", ""],
  ])("rejects %s", (_name, value) => {
    expect(resolveNextPath(value)).toBeNull();
  });

  it("rejects an array and undefined", () => {
    expect(resolveNextPath(["/invitations/accept"])).toBeNull();
    expect(resolveNextPath(undefined)).toBeNull();
  });
});
