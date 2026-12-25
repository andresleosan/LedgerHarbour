import type { LedgerStore } from "../ledger/contract";
import { CONTROL, SYSTEM } from "../ledger/standard-chart";
import type { ProfileReader } from "../profile/contract";
import { ruleAt } from "../rules";
import type { BusinessId } from "../tenancy/types";
import { emptyRegistration, type AllocationReader, type CloseCheck, type InboxItem, type InboxSource, type OpenItem, type OpenItemSource, type Registration } from "../registry/contract";
import { type PayRun, type PayrollRepository } from "./repository";

export interface PayrollRegistrationDependencies {
  payroll(): Promise<PayrollRepository>;
  ledger(): Promise<LedgerStore>;
  allocations(): Promise<AllocationReader>;
  profiles(): Promise<ProfileReader>;
  today(): string;
}

/** Resolved when first used, not when imported: the registry imports this file and the persistence module imports the registry's neighbours. */
function runtimeDependencies(): PayrollRegistrationDependencies {
  const persistence = async () => (await import("../persistence/repository-factory")).getPersistenceContext();
  return {
    payroll: async () => (await persistence()).payrollRepository,
    ledger: async () => (await persistence()).ledgerStore,
    allocations: async () => (await persistence()).allocationReader,
    profiles: async () => (await persistence()).profileReader,
    today: () => new Date().toISOString().slice(0, 10),
  };
}

function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

function monthEnd(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function previousPeriod(date: string): string {
  const [year, month] = date.split("-").map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}

/** Money out is negative; what a payment to an authority or an employee still has to cover. */
async function outstanding(allocations: AllocationReader, businessId: BusinessId, source: string, itemId: string, owedPence: number): Promise<number> {
  const paid = (await allocations.forItem(businessId, source, itemId)).reduce((total, allocation) => total + Math.abs(allocation.amountPence), 0);
  return -Math.max(0, owedPence - paid);
}

interface SourceDefinition {
  source: string;
  account: string;
  /** One item per run (net pay) or one per month (the two payments to the authorities). */
  perRun: boolean;
  owed(run: PayRun): number;
  reference(run: PayRun | { period: string }): string;
}

const DEFINITIONS: SourceDefinition[] = [
  { source: "net_pay", account: CONTROL.wagesPayable, perRun: true, owed: (run) => run.netPence, reference: (run) => `Pay run ${run.period}` },
  { source: "itis_payment", account: CONTROL.itisPayable, perRun: false, owed: (run) => run.itisPence, reference: (run) => `ITIS ${run.period}` },
  { source: "contributions_payment", account: CONTROL.socialSecurityPayable, perRun: false, owed: (run) => run.primaryPence + run.secondaryPence, reference: (run) => `Contributions ${run.period}` },
];

export function createPayrollOpenItemSources(dependencies: PayrollRegistrationDependencies = runtimeDependencies()): OpenItemSource[] {
  return DEFINITIONS.map((definition): OpenItemSource => ({
    source: definition.source,
    async list(businessId) {
      const runs = await (await dependencies.payroll()).listPayRuns(businessId, { status: "posted" });
      const allocations = await dependencies.allocations();
      const groups = new Map<string, PayRun[]>();
      for (const run of runs) groups.set(definition.perRun ? run.id : run.period, [...(groups.get(definition.perRun ? run.id : run.period) ?? []), run]);
      const items: OpenItem[] = [];
      for (const [id, group] of groups) {
        const owed = group.reduce((total, run) => total + definition.owed(run), 0);
        const left = await outstanding(allocations, businessId, definition.source, id, owed);
        if (left === 0) continue;
        items.push({
          source: definition.source,
          id,
          account: definition.account,
          contactName: null,
          date: group.map((run) => run.runDate).sort().at(-1)!,
          reference: definition.reference(group[0]),
          outstandingPence: left,
          ...(definition.perRun ? { partsPence: group[0].lines.map((line) => line.netPence) } : {}),
        });
      }
      return items.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    },
    // What is outstanding is read from the allocations each time, so a repeated call changes nothing.
    async settled() {},
  }));
}

/**
 * `payroll_tied`: every run dated in the range is posted (no draft left), and each posted run's live
 * ledger entry agrees with the run's own totals (a voided run has no net effect left in the books).
 */
export function createPayrollTiedCheck(dependencies: PayrollRegistrationDependencies = runtimeDependencies()): CloseCheck {
  return {
    key: "payroll_tied",
    async run(businessId, range) {
      const runs = (await (await dependencies.payroll()).listPayRuns(businessId)).filter((run) => run.runDate >= range.from && run.runDate <= range.to);
      if (runs.length === 0) return { status: "not_applicable", detail: "No pay runs in this period.", es: "No hay nóminas en este periodo." };
      const drafts = runs.filter((run) => run.status === "draft");
      if (drafts.length > 0) return { status: "open", detail: `${drafts.length} pay run${drafts.length === 1 ? " is" : "s are"} not posted yet.`, es: drafts.length === 1 ? "1 nómina sin pasar a los libros." : `${drafts.length} nóminas sin pasar a los libros.` };
      const ledger = await dependencies.ledger();
      const off: string[] = [];
      for (const run of runs) {
        const entries = await ledger.listEntries(businessId, { sourceKind: "pay_run", sourceId: run.id });
        const net = new Map<string, number>();
        for (const line of entries.flatMap((entry) => entry.lines)) net.set(line.account, (net.get(line.account) ?? 0) + line.debitPence - line.creditPence);
        const expected = run.status === "void"
          ? new Map<string, number>()
          : new Map<string, number>([
            [SYSTEM.wages, run.grossPence],
            [SYSTEM.employerContributions, run.secondaryPence],
            [CONTROL.wagesPayable, -run.netPence],
            [CONTROL.itisPayable, -run.itisPence],
            [CONTROL.socialSecurityPayable, -(run.primaryPence + run.secondaryPence)],
          ]);
        const accounts = new Set([...net.keys(), ...expected.keys()]);
        if ([...accounts].some((account) => (net.get(account) ?? 0) !== (expected.get(account) ?? 0))) off.push(run.period);
      }
      if (off.length > 0) return { status: "open", detail: `The books and the pay run differ for ${[...new Set(off)].join(", ")}.`, es: `Los libros y la nómina no coinciden en ${[...new Set(off)].join(", ")}.` };
      return { status: "done", detail: `${runs.length} pay run${runs.length === 1 ? "" : "s"} agree with the books.`, es: runs.length === 1 ? "1 nómina cuadra con los libros." : `${runs.length} nóminas cuadran con los libros.` };
    },
  };
}

export function createPayrollInboxSource(dependencies: PayrollRegistrationDependencies = runtimeDependencies()): InboxSource {
  return {
    async list(businessId) {
      const today = dependencies.today();
      const profile = await (await dependencies.profiles()).profileAt(businessId, today);
      if (!profile.employer) return [];
      const payroll = await dependencies.payroll();
      const items: InboxItem[] = [];
      const dueDays = Number((await ruleAt("employer.return_due_days", today)).value);
      const period = previousPeriod(today);
      const dueDate = addDays(monthEnd(period), dueDays);
      const href = `/business/${businessId}/payroll`;
      const runs = await payroll.listPayRuns(businessId, { period });
      if (!runs.some((run) => run.status === "posted")) {
        items.push({
          id: `payroll-run-${period}`,
          kind: "payroll_run_due",
          title: `Record the pay run for ${period}`,
          why: `The monthly return for ${period} and the two payments are due on ${dueDate}.`,
          ifSkipped: "The return is late and a penalty can follow.",
          es: { title: `Anotar la nómina de ${period}`, why: `La declaración mensual de ${period} y los dos pagos vencen el ${dueDate}.`, ifSkipped: "La declaración llega tarde y puede haber multa." },
          href,
          urgency: today > dueDate ? 3 : 2,
          dueDate,
        });
      }
      const employees = (await payroll.listEmployees(businessId)).filter((employee) => employee.isActive);
      const unidentified = employees.filter((employee) => employee.tinEncrypted === null || employee.socialSecurityNumberEncrypted === null);
      if (unidentified.length > 0) {
        items.push({
          id: "payroll-identifiers-missing",
          kind: "payroll_identifiers_missing",
          title: `${unidentified.length} employee${unidentified.length === 1 ? " has" : "s have"} no tax or social security number`,
          why: "The monthly return cannot be prepared without both numbers for each employee.",
          ifSkipped: "The return stays blocked.",
          es: { title: `${unidentified.length} ${unidentified.length === 1 ? "empleado no tiene" : "empleados no tienen"} TIN o número de seguridad social`, why: "Sin los dos números de cada empleado no se puede preparar la declaración mensual.", ifSkipped: "La declaración sigue bloqueada." },
          href,
          urgency: 2,
          dueDate,
        });
      }
      const thisYear = today.slice(0, 4);
      const stale = employees.filter((employee) => employee.itisNoticeDate !== null && employee.itisNoticeDate.slice(0, 4) < thisYear);
      if (stale.length > 0) {
        items.push({
          id: "payroll-rate-notice-old",
          kind: "payroll_rate_notice_old",
          title: `${stale.length} income tax rate notice${stale.length === 1 ? " is" : "s are"} from an earlier year`,
          why: "Revenue Jersey issues a new rate notice each year; the old rate may no longer be right.",
          ifSkipped: "Tax may be deducted at the wrong rate.",
          es: { title: `${stale.length} ${stale.length === 1 ? "notificación de tipo de impuesto es" : "notificaciones de tipo de impuesto son"} de otro año`, why: "Revenue Jersey manda una notificación nueva cada año; el tipo antiguo puede no valer ya.", ifSkipped: "Podrías descontar un impuesto equivocado." },
          href,
          urgency: 1,
          dueDate: null,
        });
      }
      return items;
    },
  };
}

export const registration: Registration = {
  ...emptyRegistration(),
  openItemSources: createPayrollOpenItemSources(),
  closeChecks: [createPayrollTiedCheck()],
  inboxSources: [createPayrollInboxSource()],
  navItems: [{
    key: "payroll",
    href: "/payroll",
    labelKey: "payroll.nav.payroll",
    icon: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4.4 3.6-8 8-8s8 3.6 8 8",
    order: 60,
    visible: (profile) => profile.employer,
  }],
};

