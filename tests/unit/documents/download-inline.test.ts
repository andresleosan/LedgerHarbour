import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { POST as uploadRoute } from "../../../src/app/api/businesses/[businessId]/documents/route";
import { GET as downloadRoute } from "../../../src/app/api/documents/[documentId]/download/route";
import { dispositionFor } from "../../../src/app/api/documents/[documentId]/download/disposition";
import { clearCurrentIdentity, setCurrentIdentity } from "../../../src/modules/auth/session";
import { resetRateLimitersForTests } from "../../../src/modules/security/rate-limit";
import { defaultOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

describe("dispositionFor", () => {
  it.each(["application/pdf", "image/jpeg", "image/png"])("is inline for %s only with inline=1", (mimeType) => {
    expect(dispositionFor(mimeType, "1")).toBe("inline");
    expect(dispositionFor(mimeType, null)).toBe("attachment");
    expect(dispositionFor(mimeType, "0")).toBe("attachment");
    expect(dispositionFor(mimeType, "")).toBe("attachment");
    expect(dispositionFor(mimeType, "true")).toBe("attachment");
  });

  it.each(["image/heic", "image/tiff", "image/svg+xml", "text/html", "application/octet-stream", ""])("is always attachment for %s", (mimeType) => {
    expect(dispositionFor(mimeType, "1")).toBe("attachment");
    expect(dispositionFor(mimeType, null)).toBe("attachment");
  });

  it("does not trust a lookalike content type", () => {
    expect(dispositionFor("APPLICATION/PDF", "1")).toBe("attachment");
    expect(dispositionFor("application/pdf; charset=utf-8", "1")).toBe("attachment");
    expect(dispositionFor(" application/pdf", "1")).toBe("attachment");
  });
});

const pdfBytes = new Uint8Array(Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n"));
const pngBytes = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
));
const identity = (id: string) => ({ providerUserId: id, email: `${id}@example.com`, displayName: id, emailVerified: true });

describe("download route, inline variant", () => {
  let businessId = "";
  let pdfId = "";
  let pngId = "";

  beforeEach(async () => {
    defaultOnboardingRepository.businesses.clear();
    defaultOnboardingRepository.memberships.splice(0);
    defaultOnboardingRepository.categories.splice(0);
    defaultOnboardingRepository.joinRequests.splice(0);
    defaultOnboardingRepository.auditEvents.splice(0);
    process.env.AUTH_MODE = "firebase";
    resetRateLimitersForTests();
    const owner = identity("inline-owner");
    const created = await createApprovedBusiness(defaultOnboardingRepository, "Inline Documents", owner);
    businessId = created.id;
    await setCurrentIdentity(owner);
    const upload = async (file: File) => {
      const form = new FormData();
      form.set("file", file);
      const response = await uploadRoute(new Request("http://localhost", { method: "POST", body: form, headers: { "content-length": String(file.size + 1000) } }), { params: Promise.resolve({ businessId }) });
      expect(response.status).toBe(201);
      return ((await response.json()) as { id: string }).id;
    };
    pdfId = await upload(new File([pdfBytes], "inline-invoice.pdf", { type: "application/pdf" }));
    pngId = await upload(new File([pngBytes], "inline-photo.png", { type: "image/png" }));
  });

  afterEach(async () => {
    await clearCurrentIdentity();
  });

  const get = (documentId: string, query = "") => downloadRoute(new Request(`http://localhost/api/documents/${documentId}/download${query}`), { params: Promise.resolve({ documentId }) });

  it("serves a PDF inline, from its stored type, sandboxed, only with inline=1", async () => {
    const inline = await get(pdfId, "?inline=1");
    expect(inline.status).toBe(200);
    expect(inline.headers.get("content-disposition")).toBe('inline; filename="inline-invoice.pdf"');
    expect(inline.headers.get("content-type")).toBe("application/pdf");
    expect(inline.headers.get("x-content-type-options")).toBe("nosniff");
    expect(inline.headers.get("content-security-policy")).toBe("sandbox");
    expect(inline.headers.get("cache-control")).toBe("private, no-store");
    await expect(inline.arrayBuffer()).resolves.toEqual(pdfBytes.buffer);
  });

  it("serves a PNG inline", async () => {
    const inline = await get(pngId, "?inline=1");
    expect(inline.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(inline.headers.get("content-type")).toBe("image/png");
    expect(inline.headers.get("content-security-policy")).toBe("sandbox");
    expect(inline.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("keeps the attachment answer, with no sandbox header, without the flag or with another value", async () => {
    for (const query of ["", "?inline=0", "?inline=true", "?inline="]) {
      const response = await get(pdfId, query);
      expect(response.headers.get("content-disposition"), query).toBe('attachment; filename="inline-invoice.pdf"');
      expect(response.headers.get("content-type"), query).toBe("application/pdf");
      expect(response.headers.get("x-content-type-options"), query).toBe("nosniff");
      expect(response.headers.get("content-security-policy"), query).toBeNull();
      await response.arrayBuffer();
    }
  });

  it("applies the same sign-in and tenant checks on the inline branch", async () => {
    await clearCurrentIdentity();
    const anonymous = await get(pdfId, "?inline=1");
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("content-disposition")).toBeNull();

    await setCurrentIdentity(identity("inline-stranger"));
    const stranger = await get(pdfId, "?inline=1");
    expect(stranger.status).toBe(403);
    expect(stranger.headers.get("content-disposition")).toBeNull();

    await setCurrentIdentity(identity("inline-owner"));
    const missing = await get("missing-document", "?inline=1");
    expect(missing.status).toBe(404);
  });
});
