import { can } from "../../../../../modules/permissions/authorize";
import type { AuthorizationRole } from "../../../../../modules/permissions/roles";

/** What the viewer may do on the money pages. It only decides what is shown; the server authorises every request. */
export interface ViewerAccess { canEdit: boolean; canManagePayroll: boolean; canReadIdentifiers: boolean; canUnlock: boolean; canInvite: boolean }

export const NO_ACCESS: ViewerAccess = { canEdit: false, canManagePayroll: false, canReadIdentifiers: false, canUnlock: false, canInvite: false };

export function accessForRole(role: AuthorizationRole): ViewerAccess {
  return {
    canEdit: can(role, "edit_finance"),
    canManagePayroll: can(role, "manage_payroll"),
    canReadIdentifiers: can(role, "read_payroll_identifiers"),
    canUnlock: can(role, "unlock_period"),
    canInvite: can(role, "remove_administrator"),
  };
}
