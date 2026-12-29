import { expect, describe, it } from "vitest";

import { buildPack } from "../../../src/modules/filings/pack";
import { loadTaxDates } from "../../../src/modules/filings/load-tax-dates";
import type { FilingDeps } from "../../../src/modules/filings/deps";
import { changeObligationStatus } from "../../../src/modules/profile/service";
import type { UserId } from "../../../src/modules/tenancy/types";
import { fakeBuilt, filingHarness, MODES } from "../../helpers/synthetic/filings";

const GST = "gst_return:2026-Q4";

for (const [name, create] of MODES) {
  describe(`the one list of tax dates: ${name}`, () => {
    it("moves a late return through sent and paid, and keeps apart what was due before the business joined", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S2", mode, { today: "2027-02-10" });
        // The day the business came in is the real day of the test: fixed here.
        const joined = (day: string): FilingDeps => ({ ...h.deps, tenancy: new Proxy(h.deps.tenancy, { get: (target, key) => {
          const member = Reflect.get(target, key, target) as unknown;
          if (typeof member !== "function") return member;
          return key === "findBusiness" ? async (id: never) => { const found = await target.findBusiness(id); return found && { ...found, activatedAt: `${day}T09:00:00.000Z` }; } : member.bind(target);
        } }) });
        const deps = joined("2026-06-01");
        const read = (actor: UserId = h.ownerId, using = deps) => loadTaxDates(h.businessId, actor, using);
        const where = async () => { const dates = await read(); return (["overdue", "next", "before", "done"] as const).flatMap((list) => dates[list].filter(({ id }) => id === GST).map(({ left, amountPence }) => [list, left, amountPence])); };
        const mark = (status: "filed" | "paid" | "approved" | "not_started") => changeObligationStatus(h.businessId, "gst_return", "2026-Q4", status, { actorId: h.ownerId, ...(status === "filed" ? { filedOn: "2027-02-01" } : status === "paid" ? { paidOn: "2027-02-02" } : {}) }, h.deps.profile);

        const start = await read();
        expect(start).toMatchObject({ today: "2027-02-10", joinedOn: "2026-06-01", canEdit: true, canApprove: true });
        expect(await where()).toEqual([["overdue", "file", null]]);
        expect(start.before.length).toBeGreaterThan(0);
        expect(start.before.every(({ dueDate }) => dueDate < "2026-06-01")).toBe(true);
        expect(start.overdue.every(({ dueDate }) => dueDate >= "2026-06-01" && dueDate < "2027-02-10")).toBe(true);
        expect(start.next.every(({ dueDate }) => dueDate >= "2027-02-10")).toBe(true);

        // Paid and not sent is not done; sent with no sheet asks about the payment.
        await mark("paid");
        expect(await where()).toEqual([["overdue", "file", null]]);
        await mark("not_started");
        await mark("filed");
        expect(await where()).toEqual([["overdue", "askPay", null]]);
        // With the amount known it is asked for, or nothing is left when the sheet says there is none.
        const sheet = (payPence: number | null): FilingDeps => ({ ...deps, builders: { gst_return: { build: async () => fakeBuilt([["box8", payPence ?? 0]], { payPence }) } } });
        await buildPack(h.businessId, "gst_return", "2026-Q4", h.ownerId, sheet(4_450));
        expect((await read(h.ownerId, sheet(4_450))).overdue.find(({ id }) => id === GST)).toMatchObject({ left: "pay", amountPence: 4_450, sheet: { status: "draft" } });
        await mark("paid");
        expect((await read(h.ownerId, sheet(4_450))).done.map(({ id }) => id)).toContain(GST);

        // The three payments of a year share one sheet and stay three rows.
        const all = await read();
        const payments = [...all.overdue, ...all.next, ...all.before].filter(({ kind, periodKey }) => kind === "personal_tax_payment" && periodKey.startsWith("2026-"));
        expect(payments.map(({ sheet: of }) => of)).toEqual(payments.map(() => ({ kind: "sole_trader_payments", periodKey: "2026", packId: null, status: null })));
        expect(payments).toHaveLength(3);

        const helper = await h.addMember("general_admin");
        expect(await read(helper)).toMatchObject({ canEdit: true, canApprove: false });
        await expect(read("nobody" as UserId)).rejects.toMatchObject({ code: "BUSINESS_ACCESS_DENIED" });
      } finally {
        await mode.close();
      }
    }, 90_000);
  });
}
