import { NextResponse, type NextRequest } from "next/server";

import { resolveLocale } from "./i18n/locale";
import {
  assertProductionConfiguration,
  ProductionConfigurationError,
} from "./modules/config/production-gate";

export function middleware(request: NextRequest) {
  try {
    assertProductionConfiguration();
    // The root layout reads the language from this header; whatever the client sent is overwritten.
    const headers = new Headers(request.headers);
    headers.set("x-lh-locale", resolveLocale(request.nextUrl.searchParams.get("locale")));
    // Path and query of this request (same origin by construction), so a signed-out visitor can come back to it after login.
    headers.set("x-lh-path", `${request.nextUrl.pathname}${request.nextUrl.search}`);
    return NextResponse.next({ request: { headers } });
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
