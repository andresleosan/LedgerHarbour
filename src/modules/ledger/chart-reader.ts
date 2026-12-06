import type { ProfileReader } from "../profile/contract";
import type { Account, ChartReader } from "./contract";
import type { LedgerRepository } from "./repository";

function toAccount(row: Account): Account {
  return {
    key: row.key,
    name: row.name,
    type: row.type,
    reportLine: row.reportLine,
    selfEmploymentField: row.selfEmploymentField,
    defaultGstTreatment: row.defaultGstTreatment,
    taxTreatment: row.taxTreatment,
    parentKey: row.parentKey,
  };
}

/**
 * The real `ChartReader`: the business's stored chart (seeded from the standard chart of its legal form
 * on first read) and the heading-to-account mapping. Headings without a mapping answer `null`.
 */
export function createLedgerChartReader(repository: LedgerRepository, profiles: ProfileReader, today: () => string = () => new Date().toISOString().slice(0, 10)): ChartReader {
  return {
    async listAccounts(businessId) {
      const profile = await profiles.profileAt(businessId, today());
      await repository.ensureChart(businessId, profile.legalForm);
      return (await repository.listAccounts(businessId)).filter((row) => row.isActive).map(toAccount);
    },
    async accountForHeading(businessId, headingId) {
      return (await repository.listHeadingMap(businessId)).get(headingId) ?? null;
    },
  };
}
