import { NextResponse, type NextRequest } from "next/server";

import { resolveLocale } from "./i18n/locale";
import {
  assertProductionConfiguration,
  ProductionConfigurationError,
} from "./modules/config/production-gate";
import { contentSecurityPolicy, CSP_HEADER } from "./modules/security/content-security-policy";
import { refuseRequest } from "./modules/security/request-gate";

export function middleware(request: NextRequest) {
  try {
    assertProductionConfiguration();
    const path = request.nextUrl.pathname;
    const refusal = refuseRequest({ method: request.method, path, query: request.nextUrl.search, headers: request.headers });
    if (refusal) {
      return NextResponse.json(
        { error: { code: refusal.code, message: "The request was refused." } },
        { status: refusal.status, headers: { "Cache-Control": "no-store" } },
      );
    }
    // The root layout reads the language from this header; whatever the client sent is overwritten.
    const headers = new Headers(request.headers);
    headers.set("x-lh-locale", resolveLocale(request.nextUrl.searchParams.get("locale")));
    // Path and query of this request (same origin by construction), so a signed-out visitor can come back to it after login.
    headers.set("x-lh-path", `${request.nextUrl.pathname}${request.nextUrl.search}`);
    // Neither the API's answers nor Firebase's own pages are pages of ours.
    if (path.startsWith("/api/") || path.startsWith("/__/")) return NextResponse.next({ request: { headers } });
    const policy = contentSecurityPolicy(btoa(crypto.randomUUID()));
    headers.set(CSP_HEADER, policy);
    const response = NextResponse.next({ request: { headers } });
    response.headers.set(CSP_HEADER, policy);
    return response;
  } catch (error) {
    if (!(error instanceof ProductionConfigurationError)) throw error;

    return NextResponse.json(
      { error: { code: "SERVICE_UNAVAILABLE", message: "Service configuration is unavailable." } },
      { status: 503 },
    );
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
