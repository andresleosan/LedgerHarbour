import { describe, expect, it } from "vitest";

import { decoded } from "../../../src/modules/shared/decoded";
import { isIsoDate } from "../../../src/modules/shared/iso-date";

describe("a day of the calendar", () => {
  it("is one that exists, written in full", () => {
    for (const day of ["2026-01-31", "2028-02-29", "9999-12-31"]) expect(isIsoDate(day), day).toBe(true);
    for (const day of ["2026-02-30", "2026-02-29", "2026-13-01", "2026-00-10", "0000-01-01", "2026-1-1", "+275760-09-13", "", null, 20260131]) expect(isIsoDate(day), String(day)).toBe(false);
  });
});

it("a badly encoded piece of the address is left as it came", () => {
  expect(decoded("a%20b")).toBe("a b");
  expect(decoded("%")).toBe("%");
});
