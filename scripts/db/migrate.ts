import { applyAllMigrations, resolveMigrationConfig } from "../../src/db/migration-runner";

try {
  const config = resolveMigrationConfig();
  const {
    initial,
    platform,
    lifecycle,
    membershipLifecycle,
    projects,
    businessRequestAudit,
    rateLimit,
    accountHeadings,
    businessTemplates,
    moneyMovements,
    invoiceCodings,
    invoicePayments,
    ...selfService
  } = await applyAllMigrations(config);
  console.log(`${initial.applied ? "Applied" : "Already applied"}: ${initial.version}`);
  console.log(`${platform.applied ? "Applied" : "Already applied"}: ${platform.version}`);
  console.log(`${lifecycle.applied ? "Applied" : "Already applied"}: ${lifecycle.version}`);
  console.log(`${membershipLifecycle.applied ? "Applied" : "Already applied"}: ${membershipLifecycle.version}`);
  console.log(`${projects.applied ? "Applied" : "Already applied"}: ${projects.version}`);
  console.log(`${businessRequestAudit.applied ? "Applied" : "Already applied"}: ${businessRequestAudit.version}`);
  console.log(`${rateLimit.applied ? "Applied" : "Already applied"}: ${rateLimit.version}`);
  console.log(`${accountHeadings.applied ? "Applied" : "Already applied"}: ${accountHeadings.version}`);
  console.log(`${businessTemplates.applied ? "Applied" : "Already applied"}: ${businessTemplates.version}`);
  console.log(`${moneyMovements.applied ? "Applied" : "Already applied"}: ${moneyMovements.version}`);
  console.log(`${invoiceCodings.applied ? "Applied" : "Already applied"}: ${invoiceCodings.version}`);
  console.log(`${invoicePayments.applied ? "Applied" : "Already applied"}: ${invoicePayments.version}`);
  for (const migration of Object.values(selfService)) console.log(`${migration.applied ? "Applied" : "Already applied"}: ${migration.version}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Migration failed");
  process.exitCode = 1;
}
