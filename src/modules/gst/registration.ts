import { emptyRegistration, type CloseCheck, type InboxItem, type InboxSource, type Registration } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import { periodsEndingIn } from "./checks";
import { filedChanges } from "./filed-changes";
import { formatPence } from "../accounting/money";
import { entriesWithoutGst, type EntryWithoutGst } from "./missing-gst";
import { resolveGstDependencies, type GstDependencies } from "./deps";
import { annualAccountingDates, gstPeriodContaining, gstReturnDueDate, type GstPeriod } from "./periods";

/**
 * A GST period counts as filed when the obligation of that same period is filed or paid (PRO-4, FIL-13) or its last day is
 * locked in the ledger. The status decides, not the filing date: a step back below filed keeps the date. Recording a filing
 * does not lock the period, because a lock on the year's last day would refuse the year-end entries.
 */
async function filedCheck(deps: Pick<GstDependencies, "ledger" | "obligations">, businessId: BusinessId): Promise<(period: GstPeriod) => Promise<boolean>> {
  // ponytail: reads every obligation period of the business (a few dozen a year); pass a due-date window if that grows.
  const recorded = new Set(
    (await deps.obligations.listPeriods(businessId, { from: "0001-01-01", to: "9999-12-31" }))
      .filter((period) => period.kind === "gst_return" && (period.status === "filed" || period.status === "paid"))
      .map((period) => `${period.periodStart}/${period.periodEnd}`),
  );
  return async (period) => recorded.has(`${period.from}/${period.to}`) || (await deps.ledger.isLocked(businessId, period.to));
}

export function createGstPeriodsFiledCheck(overrides: Partial<GstDependencies> = {}): CloseCheck {
  return {
    key: "gst_periods_filed",
    async run(businessId, range) {
      const { ledger, profiles, obligations } = await resolveGstDependencies(overrides, ["ledger", "profiles", "obligations"]);
      const profile = await profiles.profileAt(businessId, range.to);
      if (!profile.gst.registered) return { status: "not_applicable", detail: "The business is not registered for GST.", es: "El negocio no está registrado en GST." };
      const candidates = profile.gst.scheme === "annual" ? [range] : periodsEndingIn(range, profile.gst.frequency);
      const registered: GstPeriod[] = [];
      for (const period of candidates) if ((await profiles.profileAt(businessId, period.to)).gst.registered) registered.push(period);
      if (registered.length === 0) return { status: "not_applicable", detail: "No GST return falls in this range.", es: "No toca ninguna declaración de GST en estas fechas." };
      const isFiled = await filedCheck({ ledger, obligations }, businessId);
      const unfiled: GstPeriod[] = [];
      for (const period of registered) if (!(await isFiled(period))) unfiled.push(period);
      if (unfiled.length === 0) return { status: "done", detail: "Every GST return in this range is filed.", es: "Todas las declaraciones de GST de estas fechas están presentadas." };
      return { status: "open", detail: `GST returns not filed: ${unfiled.map((period) => `${period.from} to ${period.to}`).join(", ")}.`, es: `Declaraciones de GST sin presentar: ${unfiled.map((period) => `del ${period.from} al ${period.to}`).join(", ")}.` };
    },
  };
}

const DAY_MS = 86_400_000;
const LATE_RETURN_ES = "Presentar el GST tarde puede costar una multa.";
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const urgencyFor = (dueDate: string, today: string): 1 | 2 | 3 => (dueDate < today ? 3 : daysBetween(today, dueDate) <= 14 ? 2 : 1);

/** Returns to review, and corrections waiting on Revenue Jersey. `today` is injectable for tests. */
export function createGstInboxSource(overrides: Partial<GstDependencies> = {}, today: () => string = () => new Date().toISOString().slice(0, 10)): InboxSource {
  return {
    async list(businessId: BusinessId) {
      const { ledger, profiles, repository, obligations } = await resolveGstDependencies(overrides, ["ledger", "profiles", "repository", "obligations"]);
      const now = today();
      const profile = await profiles.profileAt(businessId, now);
      if (!profile.gst.registered) return [];
      const isFiled = await filedCheck({ ledger, obligations }, businessId);
      const items: InboxItem[] = [];
      const href = (period: GstPeriod) => `/business/${businessId}/gst?from=${period.from}&to=${period.to}`;

      if (profile.gst.scheme === "annual") {
        const year = Number(now.slice(0, 4));
        const last: GstPeriod = { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
        const dates = await annualAccountingDates(last);
        if (!(await isFiled(last))) {
          items.push({ id: `gst-return-${last.to}`, kind: "gst_return", title: `GST annual return for ${last.from} to ${last.to}`, why: `It is due on ${dates.returnDue}.`, ifSkipped: "A late GST return can cost a penalty.", es: { title: `Declaración anual de GST del ${last.from} al ${last.to}`, why: `Vence el ${dates.returnDue}.`, ifSkipped: LATE_RETURN_ES }, href: href(last), urgency: urgencyFor(dates.returnDue, now), dueDate: dates.returnDue });
        }
        const current = await annualAccountingDates({ from: `${year}-01-01`, to: `${year}-12-31` });
        if (current.interimPaymentDue >= now) {
          items.push({ id: `gst-interim-${current.interimPaymentDue}`, kind: "gst_interim_payment", title: "GST interim payment", why: `The interim payment is due on ${current.interimPaymentDue}.`, ifSkipped: "A late GST payment can cost a penalty.", es: { title: "Pago a cuenta de GST", why: `El pago a cuenta vence el ${current.interimPaymentDue}.`, ifSkipped: "Pagar el GST tarde puede costar una multa." }, href: `/business/${businessId}/gst`, urgency: urgencyFor(current.interimPaymentDue, now), dueDate: current.interimPaymentDue });
        }
      } else {
        // The two most recent periods that have ended and are not filed.
        let cursor = gstPeriodContaining(now, profile.gst.frequency);
        for (let step = 0; step < 4 && items.length < 2; step += 1) {
          const previousEnd = new Date(Date.parse(`${cursor.from}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
          cursor = gstPeriodContaining(previousEnd, profile.gst.frequency);
          if (!(await profiles.profileAt(businessId, cursor.to)).gst.registered) break;
          if (await isFiled(cursor)) continue;
          const due = await gstReturnDueDate(cursor.to);
          items.push({ id: `gst-return-${cursor.to}`, kind: "gst_return", title: `GST return for ${cursor.from} to ${cursor.to}`, why: `It is due on ${due}.`, ifSkipped: "A late GST return can cost a penalty.", es: { title: `Declaración de GST del ${cursor.from} al ${cursor.to}`, why: `Vence el ${due}.`, ifSkipped: LATE_RETURN_ES }, href: href(cursor), urgency: urgencyFor(due, now), dueDate: due });
        }
      }

      const withoutGst: Array<EntryWithoutGst & { period: GstPeriod }> = [];
      for (const entry of await entriesWithoutGst(businessId, overrides)) {
        const period = profile.gst.scheme === "annual" ? { from: `${entry.date.slice(0, 4)}-01-01`, to: `${entry.date.slice(0, 4)}-12-31` } : gstPeriodContaining(entry.date, profile.gst.frequency);
        // Once a return is filed, what it left out is that return's own notice.
        if (!(await isFiled(period))) withoutGst.push({ ...entry, period });
      }
      if (withoutGst.length > 0) {
        const count = (side: "sale" | "purchase") => withoutGst.filter((entry) => entry.side === side).length;
        const [sales, purchases] = [count("sale"), count("purchase")];
        const said = (one: string, many: string, total: number) => (total === 0 ? [] : [`${total} ${total === 1 ? one : many}`]);
        const single = withoutGst.length === 1;
        items.push({
          id: `gst-entries-without-${withoutGst[0].entryId}`, kind: "gst_entries_without", title: `${[...said("sale", "sales", sales), ...said("purchase or cost", "purchases or costs", purchases)].join(" and ")} ${single ? "has" : "have"} no GST`,
          why: "They are dated after you registered and were entered before you said so here.", ifSkipped: sales > 0 ? "You owe the GST of those sales all the same, and no return has it." : "You may be paying GST you could claim back.",
          es: { title: `${[...said("venta", "ventas", sales), ...said("compra o gasto", "compras o gastos", purchases)].join(" y ")} ${single ? "no lleva" : "no llevan"} GST`, why: "Son de después de registrarte y se anotaron antes de decirlo aquí.", ifSkipped: sales > 0 ? "El GST de esas ventas lo debes igual, y no está en ninguna declaración." : "Puedes estar pagando GST que podrías recuperar." },
          href: href(withoutGst[0].period), urgency: 2, dueDate: null,
        });
      }

      for (const { period, gstEffectPence } of await filedChanges(businessId, overrides)) {
        const amount = `£${formatPence(Math.abs(gstEffectPence))}`;
        const less = gstEffectPence < 0;
        items.push({
          id: `gst-filed-changed-${period.to}`, kind: "gst_filed_changed", title: `The GST return for ${period.from} to ${period.to} has changed since you filed it`,
          why: `The books now have ${amount} ${less ? "less" : "more"} GST to pay. The correction is ready: one tap carries it to your current return.`, ifSkipped: less ? "You pay GST you do not owe." : "That GST is not declared in any return.",
          es: { title: `La declaración de GST del ${period.from} al ${period.to} ha cambiado desde que la presentaste`, why: `Tus libros tienen ahora ${amount} ${less ? "menos" : "más"} de GST. La corrección está lista: un toque la lleva a tu declaración actual.`, ifSkipped: less ? "Pagas GST que no debes." : "Ese GST no está en ninguna declaración." },
          href: href(period), urgency: 2, dueDate: null,
        });
      }

      for (const adjustment of await repository.list(businessId, { route: "revenue_jersey" })) {
        if (adjustment.reportedOn) continue;
        items.push({ id: `gst-disclosure-${adjustment.id}`, kind: "gst_disclosure", title: "A GST correction is waiting for Revenue Jersey", why: `${adjustment.description} (${adjustment.originalPeriodFrom} to ${adjustment.originalPeriodTo}).`, ifSkipped: "The error stays in the filed return.", es: { title: "Hay una corrección de GST por comunicar a Revenue Jersey", why: `${adjustment.description} (del ${adjustment.originalPeriodFrom} al ${adjustment.originalPeriodTo}).`, ifSkipped: "El error se queda en la declaración presentada." }, href: `/business/${businessId}/gst`, urgency: 2, dueDate: null });
      }
      return items;
    },
  };
}

export const registration: Registration = {
  ...emptyRegistration(),
  closeChecks: [createGstPeriodsFiledCheck()],
  inboxSources: [createGstInboxSource()],
  navItems: [{ key: "gst", href: "/gst", labelKey: "gst.nav.gst", icon: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", order: 60, visible: (profile) => profile.gst.registered }],
};
