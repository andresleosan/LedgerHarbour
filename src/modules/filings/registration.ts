import { emptyRegistration, type InboxItem, type InboxSource, type Registration } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import type { FilingDeps } from "./deps";

/**
 * Packs waiting for the owner: a draft to check and approve, and an approved pack not yet recorded as filed. The pack and
 * persistence modules load when the source is first read, not when this file is imported: the registry imports it.
 */
export function createFilingInboxSource(resolve: () => Promise<FilingDeps> | FilingDeps = async () => (await import("./deps")).runtimeFilingDeps(), today: () => string = () => new Date().toISOString().slice(0, 10)): InboxSource {
  return {
    async list(businessId: BusinessId) {
      const deps = await resolve();
      const { withEffectiveStatus } = await import("./pack");
      const { obligationKindFor } = await import("./obligations");
      const items: InboxItem[] = [];
      const latest = new Map<string, Awaited<ReturnType<FilingDeps["repository"]["listPacks"]>>[number]>();
      for (const pack of await deps.repository.listPacks(businessId)) {
        const key = `${pack.kind}:${pack.periodKey}`;
        if (!latest.has(key) || latest.get(key)!.version < pack.version) latest.set(key, pack);
      }
      for (const stored of latest.values()) {
        const pack = await withEffectiveStatus(deps, stored);
        const href = `/business/${businessId}/filings?pack=${pack.id}`;
        const title = `${pack.kind.replace(/_/g, " ")} ${pack.periodKey}`;
        if (pack.status === "draft") {
          items.push({ id: `filing-draft-${pack.id}`, kind: "filing_draft", title: `Check and approve: ${title}`, why: "The figures are prepared from your books and wait for your check.", ifSkipped: "Nothing is filed for you, so the filing date can pass.", href, urgency: 2, dueDate: pack.payByDate });
        } else if (pack.status === "invalid") {
          items.push({ id: `filing-invalid-${pack.id}`, kind: "filing_invalid", title: `Prepare again: ${title}`, why: pack.invalidReason ?? "The year it was prepared from has changed.", ifSkipped: "The old figures no longer match your books.", href, urgency: 2, dueDate: null });
        } else if (pack.status === "approved") {
          const obligation = obligationKindFor(pack.kind);
          const period = obligation ? await deps.profile.repository.findPeriod(businessId, obligation, pack.periodKey) : null;
          if (period && period.status === "approved") {
            items.push({ id: `filing-to-file-${pack.id}`, kind: "filing_to_file", title: `File and record: ${title}`, why: `It is approved and due on ${period.dueDate}.`, ifSkipped: "A late filing can cost a penalty.", href, urgency: period.dueDate < today() ? 3 : 2, dueDate: period.dueDate });
          }
        }
      }
      return items;
    },
  };
}

export const registration: Registration = {
  ...emptyRegistration(),
  inboxSources: [createFilingInboxSource()],
  navItems: [{ key: "filings", href: "/filings", labelKey: "filings.nav.filings", icon: "M6 3h9l3 3v15H6zM9 11h6M9 15h6M9 7h3", order: 80, mobile: false, visible: () => true }],
};
