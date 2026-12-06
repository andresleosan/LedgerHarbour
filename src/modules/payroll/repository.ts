import type { Database } from "../../db/client";
import { notBuiltYet } from "../shared/not-built-yet";

/** Stub created by Task 0: the owner of `payroll` replaces this interface and both factories. */
export interface PayrollRepository {
  // Filled by the owning task.
  readonly slot?: never;
}

export function createMemoryPayrollRepository(): PayrollRepository {
  return notBuiltYet<PayrollRepository>("payrollRepository");
}

export function createPostgresPayrollRepository(database: Database): PayrollRepository {
  void database;
  return notBuiltYet<PayrollRepository>("payrollRepository");
}
