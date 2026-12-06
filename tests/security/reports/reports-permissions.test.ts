import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../../src/modules/auth/session";
import type { Capability } from "../../../src/modules/permissions/capabilities";
import type { Membership } from "../../../src/modules/tenancy/types";

const denied = new Set<Capability>();

vi.mock("../../../src/modules/permissions/authorize", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../../src/modules/permissions/authorize")>();
  return {
    ...original,
    requireCapability: (membership: Membership, capability: Capability) => {
      if (denied.has(capability)) throw new original.AuthorizationError("CAPABILITY_REQUIRED", "Capability required");
      return original.requireCapability(membership, capability);
    },
  };
});
vi.mock("../../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { GET as entriesRoute } from "../../../src/app/api/businesses/[businessId]/reports/entries/route";
import { GET as reportRoute } from "../../../src/app/api/businesses/[businessId]/reports/[report]/route";
import { getPersistenceContext, resetPersistenceContextForTests } from "../../../src/modules/persistence/repository-factory";
import { defaultOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const identity = (name: string): AuthIdentity => ({ provider: "firebase", providerUserId: `reports-${name}`, email: `reports-${name}@example.com`, displayName: name, emailVerified: true });
const ownerA = identity("owner-a");
const ownerB = identity("owner-b");
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const get = (query = "") => new Request(`http://localhost/api?${query}`);
const YEAR = "from=2026-01-01&to=2026-12-31";
const NAMES = ["profit-and-loss", "balance-sheet", "suppliers", "customers", "gst"] as const;

async function fixture() {
  delete process.env.PERSISTENCE_MODE;
  await resetPersistenceContextForTests();
  const stamp = `${Date.now()}-${Math.random()}`;
  const a = await createApprovedBusiness(defaultOnboardingRepository, `Reports A ${stamp}`, ownerA);
  const b = await createApprovedBusiness(defaultOnboardingRepository, `Reports B ${stamp}`, ownerB);
  const { ledgerStore } = getPersistenceContext();
  await ledgerStore.post({ businessId: a.id, sourceKind: "takings", sourceId: "t1", date: "2026-02-01", narrative: "Secret takings of A", lines: [{ account: "bank:a-bank", debitPence: 777_700, creditPence: 0 }, { account: "income.sales", debitPence: 0, creditPence: 777_700 }] });
  return { a, b };
}

beforeEach(() => denied.clear());

describe("reports API", () => {
  const mockedIdentity = vi.mocked(getCurrentIdentity);

  it("serves a member the figures of their own business, never cached", async () => {
    const { a } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    const response = await reportRoute(get(YEAR), params({ businessId: a.id, report: "profit-and-loss" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json() as { kind: string; report: { netProfit: { current: { pence: number; drill: unknown } } } };
    expect(body.kind).toBe("profitAndLoss");
    expect(body.report.netProfit.current.pence).toBe(777_700);
    const opened = await entriesRoute(get(`drill=${encodeURIComponent(JSON.stringify(body.report.netProfit.current.drill))}`), params({ businessId: a.id }));
    expect(opened.status).toBe(200);
    expect(await opened.json()).toMatchObject({ totalPence: 777_700, entries: [{ narrative: "Secret takings of A", pence: 777_700 }] });
  });

  it("refuses another business's member the same way for every report and the entries, and leaks nothing", async () => {
    const { a, b } = await fixture();
    mockedIdentity.mockResolvedValue(ownerB);
    const refusal = { status: 404, body: { error: { code: "BUSINESS_ACCESS_DENIED", message: "Business access denied." } } };
    for (const report of NAMES) {
      const crossed = await reportRoute(get(`${YEAR}&at=2026-12-31`), params({ businessId: a.id, report }));
      expect({ status: crossed.status, body: await crossed.json() }, report).toEqual(refusal);
    }
    const drill = encodeURIComponent(JSON.stringify({ accounts: ["income.sales"], to: "2026-12-31", sign: -1 }));
    const crossedEntries = await entriesRoute(get(`drill=${drill}`), params({ businessId: a.id }));
    expect({ status: crossedEntries.status, body: await crossedEntries.json() }).toEqual(refusal);
    // B's own reports hold nothing of A's, even asked with A's account names.
    const own = await entriesRoute(get(`drill=${drill}`), params({ businessId: b.id }));
    const text = await own.text();
    expect(JSON.parse(text)).toEqual({ entries: [], totalPence: 0 });
    for (const leak of ["Secret takings", "777700"]) expect(text).not.toContain(leak);
  });

  it("refuses a member without read_finance, an outsider and an anonymous caller on every route", async () => {
    const { a } = await fixture();
    const attempts = () => [
      reportRoute(get(YEAR), params({ businessId: a.id, report: "profit-and-loss" })),
      reportRoute(get(`${YEAR}&format=csv`), params({ businessId: a.id, report: "profit-and-loss" })),
      reportRoute(get(`${YEAR}&format=pdf`), params({ businessId: a.id, report: "gst" })),
      entriesRoute(get(`drill=${encodeURIComponent(JSON.stringify({ accounts: ["income.sales"], to: "2026-12-31", sign: -1 }))}`), params({ businessId: a.id })),
    ];
    mockedIdentity.mockResolvedValue(ownerA);
    denied.add("read_finance");
    for (const response of await Promise.all(attempts())) {
      expect({ status: response.status, body: await response.json() }).toMatchObject({ status: 403, body: { error: { code: "INSUFFICIENT_CAPABILITY" } } });
    }
    denied.clear();
    mockedIdentity.mockResolvedValue(identity("outsider"));
    for (const response of await Promise.all(attempts())) expect(response.status).toBe(404);
    mockedIdentity.mockResolvedValue(null);
    for (const response of await Promise.all(attempts())) expect(response.status).toBe(401);
  });

  it("downloads CSV and PDF files and records each download in the audit trail", async () => {
    const { a } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    const csv = await reportRoute(get(`${YEAR}&format=csv&locale=es`), params({ businessId: a.id, report: "profit-and-loss" }));
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("content-disposition")).toMatch(/^attachment; filename="profit-and-loss-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(await csv.text()).toContain("Beneficio neto,7777.00");
    const pdf = await reportRoute(get(`${YEAR}&format=pdf`), params({ businessId: a.id, report: "profit-and-loss" }));
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))).toBe("%PDF-");
    const events = (await getPersistenceContext().tenancyRepository.listAuditEvents(a.id)).filter((event) => event.type === "report_exported");
    expect(events.map((event) => event.entityId)).toEqual(["profit-and-loss", "profit-and-loss"]);
  });

  it("answers a bad request with 400 and an unknown year with 404", async () => {
    const { a } = await fixture();
    mockedIdentity.mockResolvedValue(ownerA);
    expect((await reportRoute(get("from=nope&to=2026-12-31"), params({ businessId: a.id, report: "profit-and-loss" }))).status).toBe(400);
    expect((await reportRoute(get(YEAR), params({ businessId: a.id, report: "nothing" }))).status).toBe(400);
    expect((await reportRoute(get("yearId=no-such-year"), params({ businessId: a.id, report: "cash" }))).status).toBe(404);
    expect((await entriesRoute(get("drill=not-json"), params({ businessId: a.id }))).status).toBe(400);
    expect((await entriesRoute(get(`drill=${encodeURIComponent(JSON.stringify({ accounts: "income.sales", to: "2026-12-31", sign: 1 }))}`), params({ businessId: a.id }))).status).toBe(400);
  });
});
