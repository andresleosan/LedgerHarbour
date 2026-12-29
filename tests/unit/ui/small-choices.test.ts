import { afterEach, expect, it, vi } from "vitest";

import { keepLast, lastUsed } from "@/app/(app)/business/[businessId]/_money/last-used";
import { likelyTwins } from "@/app/(app)/business/[businessId]/contacts/likely-twins";
import { byOwed } from "@/app/(app)/business/[businessId]/sales/invoice-status";
import type { InvoiceView } from "@/app/(app)/business/[businessId]/sales/sales-api";

afterEach(() => vi.unstubAllGlobals());

it("proposes the category of last time only while it is still offered, and lives without storage", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) } });
  keepLast("b1", "takings", "c1");
  expect(lastUsed("b1", "takings", [{ id: "c1" }])).toBe("c1");
  expect([lastUsed("b1", "takings", [{ id: "c2" }]), lastUsed("b2", "takings", [{ id: "c1" }])]).toEqual(["", ""]);
  vi.stubGlobal("window", { get localStorage() { throw new Error("blocked"); } });
  expect(() => keepLast("b1", "takings", "c1")).not.toThrow();
  expect(lastUsed("b1", "takings", [{ id: "c1" }])).toBe("");
});

it("finds two suppliers whose names only differ in signs or «Ltd», and keeps the one with more invoices", () => {
  const supplier = (id: string, name: string, invoices: number) => ({ id, name, invoices });
  expect(likelyTwins([supplier("a", "Café Ejemplo", 1), supplier("b", "Other", 9), supplier("c", "CAFE-EJEMPLO Ltd", 4)])).toEqual({ fromId: "a", intoId: "c" });
  expect(likelyTwins([supplier("a", "Example Cafe", 1), supplier("b", "Example Cafe Two", 1), supplier("c", "—", 0), supplier("d", "?", 0)])).toBeUndefined();
});

it("lists first who owes: late from the oldest, then the rest owed, then what is settled from the newest", () => {
  const invoice = (id: string, outstandingPence: number, dueDate: string | null, issueDate = "2026-01-01") => ({ id, outstandingPence, dueDate, issueDate, serialNumber: 1 }) as unknown as InvoiceView;
  const list = [invoice("paid-old", 0, "2026-01-05"), invoice("no-date", 5, null), invoice("paid-new", 0, "2026-01-05", "2026-03-01"), invoice("next", 5, "2026-12-31"), invoice("late", 5, "2026-06-01"), invoice("latest", 5, "2026-02-01")];
  expect(list.sort(byOwed("2026-12-07")).map(({ id }) => id)).toEqual(["latest", "late", "next", "no-date", "paid-new", "paid-old"]);
});
