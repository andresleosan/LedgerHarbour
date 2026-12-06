import { NextResponse } from "next/server";

import { moneyErrorResponse } from "../accounting/money-route-support";
import { getPersistenceContext } from "../persistence/repository-factory";
import { defaultReportDeps } from "./ledger-read";
import type { ReportServiceDependencies } from "./report-service";
import { ReportError } from "./types";

/** The reports read the same persistence context as every other route. */
export function reportRouteDependencies(): ReportServiceDependencies {
  return { tenancyRepository: getPersistenceContext().tenancyRepository, reports: defaultReportDeps() };
}

export function reportErrorResponse(error: unknown): NextResponse {
  if (error instanceof ReportError) {
    const status = error.code === "YEAR_NOT_FOUND" ? 404 : 400;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status });
  }
  return moneyErrorResponse(error);
}
