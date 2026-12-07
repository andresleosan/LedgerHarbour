import type { IdentifierRead } from "../profile/service";
import type { BusinessId, UserId } from "../tenancy/types";
import type { FilingDeps } from "./deps";
import type { BuiltPack, PackKind } from "./types";

/** What a pack kind is given. */
export interface BuildContext {
  businessId: BusinessId;
  kind: PackKind;
  periodKey: string;
  actorId: UserId;
  deps: FilingDeps;
  today: string;
  /**
   * The business identifiers: plain only when the actor holds `read_payroll_identifiers` (and the read is audited),
   * masked otherwise. Call it only when the sheet prints one.
   */
  identifiers(): Promise<IdentifierRead>;
}

/** One kind of filing. It decides content only: the framework renders, hashes, versions, stores and approves. */
export interface PackBuilder {
  build(context: BuildContext): Promise<BuiltPack>;
}
