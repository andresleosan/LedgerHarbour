import type { Settling } from "../shared/settling";
import type { BusinessId, UserId } from "../tenancy/types";
import type { PayRun } from "./repository";

/** One payment the bank already made, filed as wages, as the owner is asked about it. */
export interface WageLine { id: string; date: string; narrative: string; amount: string }

/** What a pay run asks of the bank's records (../bank/wage-payments.ts). Payroll itself writes no movement and pays nobody. */
export interface WagePayments {
  /** Money out of the run's month that was filed as wages and pays nothing known: it may be this run's pay. */
  filed(businessId: BusinessId, run: Pick<PayRun, "period" | "runDate">): Promise<WageLine[]>;
  /** The payments the owner named become the payment of the run. */
  join(businessId: BusinessId, run: Pick<PayRun, "id" | "netPence">, movementIds: readonly string[], actorId: UserId): Promise<void>;
  /** A run corrected to a smaller take-home pay lets go of what its payments have over, which waits to be answered. */
  trim(businessId: BusinessId, run: Pick<PayRun, "id" | "netPence">, actorId: UserId): Promise<void>;
  /** What paid a run pays the one of its month that takes its place. The books do not change: both owe it to the staff. */
  move(businessId: BusinessId, fromId: string, toId: string): Promise<void>;
  /** A cancelled run is paid by nothing: each payment goes back to what it was filed as. */
  release(businessId: BusinessId, payRunId: string, actorId: UserId): Promise<void>;
  /** The turn in which the bank's lines are matched: a run enters or leaves the books in it too, so neither misses the other. */
  settling: Settling;
}
