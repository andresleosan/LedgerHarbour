import { createHash, randomBytes } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../src/modules/auth/session";
import { getPersistenceContext, resetPersistenceContextForTests } from "../../src/modules/persistence/repository-factory";
import { defaultOnboardingRepository } from "../../src/modules/tenancy/business-service";
import { createApprovedBusiness } from "../helpers/business-fixtures";

vi.mock("../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { GET as readerStatusGet } from "../../src/app/api/businesses/[businessId]/reader-status/route";

// LH-082: whether the local reader is on, as a member of the business sees it. Invented people and businesses only.
const identity = (name: string): AuthIdentity => ({ provider: "firebase", providerUserId: `reader-status-${name}`, email: `reader-status-${name}@example.com`, displayName: name, emailVerified: true });
const owner = identity("owner");
const otherOwner = identity("other-owner");
const outsider = identity("outsider");
const mockedIdentity = vi.mocked(getCurrentIdentity);
const token = randomBytes(32).toString("base64url");

const status = (businessId: string) => readerStatusGet(new Request(`http://localhost/api/businesses/${businessId}/reader-status`), { params: Promise.resolve({ businessId }) });

describe("reader status", () => {
  beforeEach(async () => {
    await resetPersistenceContextForTests();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    mockedIdentity.mockReset();
  });

  it("asks for a session first", async () => {
    mockedIdentity.mockResolvedValue(null);
    const business = await createApprovedBusiness(defaultOnboardingRepository, "Reader Status Session Ltd", owner);
    expect((await status(business.id)).status).toBe(401);
  });

  it("is refused to someone who is not a member, as if the business did not exist", async () => {
    const business = await createApprovedBusiness(defaultOnboardingRepository, "Reader Status Private Ltd", owner);
    await createApprovedBusiness(defaultOnboardingRepository, "Reader Status Other Ltd", otherOwner);
    for (const stranger of [outsider, otherOwner]) {
      mockedIdentity.mockResolvedValue(stranger);
      const answer = await status(business.id);
      expect(answer.status).toBe(404);
      expect(JSON.stringify(await answer.json())).not.toMatch(/enabled|online/);
    }
    mockedIdentity.mockResolvedValue(owner);
    expect((await status("no-such-business")).status).toBe(404);
  });

  it("says off when the reader is not set up, even if a reader spoke", async () => {
    const business = await createApprovedBusiness(defaultOnboardingRepository, "Reader Status Off Ltd", owner);
    await getPersistenceContext().workerQueue.claim({ workerId: "pc-test", kinds: ["line_proposal"], waitMs: 0 });
    mockedIdentity.mockResolvedValue(owner);
    const answer = await status(business.id);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    expect(await answer.json()).toEqual({ enabled: false, online: false });
  });

  it("says on once the reader has spoken, with nothing else in the answer", async () => {
    vi.stubEnv("WORKER_TOKEN_SHA256", createHash("sha256").update(token).digest("hex"));
    vi.stubEnv("WORKER_HOST", "reader.example.ts.net:9480");
    const business = await createApprovedBusiness(defaultOnboardingRepository, "Reader Status On Ltd", owner);
    await createApprovedBusiness(defaultOnboardingRepository, "Reader Status Neighbour Ltd", otherOwner);
    mockedIdentity.mockResolvedValue(owner);
    await getPersistenceContext().workerQueue.claim({ workerId: "pc-test", kinds: ["line_proposal"], waitMs: 0 });
    const answer = await status(business.id);
    expect(answer.status).toBe(200);
    const body = await answer.json();
    expect(body).toEqual({ enabled: true, online: true });
    expect(JSON.stringify(body)).not.toContain(token);
  });
});
