import { expect, it } from "vitest";

import { dueText } from "@/ui/due-text";

it("says when something is due, late only after its day, with the year only when it is another one", () => {
  const today = "2026-12-07";
  expect(dueText("2026-12-06", today, "en")).toEqual({ text: "Overdue since 6 Dec", late: true });
  expect(dueText(today, today, "en")).toEqual({ text: "Due today", late: false });
  expect(dueText("2026-12-08", today, "en")).toEqual({ text: "Due 8 Dec", late: false });
  expect(dueText("2027-01-31", today, "en")).toEqual({ text: "Due 31 Jan 2027", late: false });
  expect(dueText("2025-09-15", today, "en")).toEqual({ text: "Overdue since 15 Sept 2025", late: true });
  expect([dueText("2026-12-06", today, "es").text, dueText(today, today, "es").text, dueText("2026-12-08", today, "es").text]).toEqual(["Venció el 6 dic", "Vence hoy", "Vence el 8 dic"]);
});
