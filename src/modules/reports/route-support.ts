import { NextResponse } from "next/server";

import { moneyErrorResponse } from "../accounting/money-route-support";
import { profitGap } from "../ledger/profit-gap";
import { getPersistenceContext } from "../persistence/repository-factory";
import { defaultReportDeps } from "./ledger-read";
import type { ReportServiceDependencies } from "./report-service";
import { ReportError } from "./types";

/** The reports read the same persistence context as every other route. */
export function reportRouteDependencies(): ReportServiceDependencies {
  return { tenancyRepository: getPersistenceContext().tenancyRepository, reports: defaultReportDeps(), profitGap: async (businessId, range) => profitGap((await import("../registry")).registry.closeChecks, businessId, range) };
}

export function reportErrorResponse(error: unknown): NextResponse {
  if (error instanceof ReportError) {
    const status = error.code === "YEAR_NOT_FOUND" ? 404 : 400;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status });
  }
  return moneyErrorResponse(error);
}
