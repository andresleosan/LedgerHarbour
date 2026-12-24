import { StatementAiConfigurationError, StatementAiUnavailableError, type LineProposalRequest, type StatementAi } from "../ai/statement-ai-contract";
import { parsePounds } from "../accounting/money";
import { requireCapability } from "../permissions/authorize";
import { createReviewAiRateLimiter, type RateLimiter } from "../security/rate-limit";
import { resolveOnboardingActor, defaultOnboardingRepository, type OnboardingActor } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import { resolveDefaultHeadingRepository, type AccountHeading, type HeadingGroup } from "../accounting/heading-service";
import { getInvoice, INVOICE_ERROR_CODES, InvoiceError, resolveDefaultInvoiceRepository, resolvePurchases, type Invoice, type InvoiceDependencies, type InvoiceRepository } from "./invoice-service";
import { autoInvoicePayload, autoInvoiceSubject } from "../worker/auto-proposal";
import { WorkerStatementAi } from "../ai/worker-statement-ai";
import type { InvoiceId } from "./ocr-provider";

/** What a purchase can be filed as: never income, a debt or the owner's capital. */
export const PURCHASE_GROUPS: readonly HeadingGroup[] = ["expenses", "cost_of_sales", "assets"];

export type CategorySuggestionDependencies = InvoiceDependencies & { ai: StatementAi | null; aiLimiter?: RateLimiter };

function totalPence(total: string | null): number {
  try {
    const pence = parsePounds(total ?? "");
    return Number.isSafeInteger(pence) && pence !== 0 ? Math.abs(pence) : 1;
  } catch {
    return 1;
  }
}

/** The question about an invoice's category, as «Por revisar» asks one about a bank line; null when there is nothing to ask with. */
export function categoryQuestion(
  invoice: Pick<Invoice, "supplier" | "invoiceDate" | "total">,
  lines: readonly { description: string | null }[],
  headings: readonly AccountHeading[],
  groups: readonly HeadingGroup[],
  locale: "en" | "es",
): { request: LineProposalRequest; categories: Record<string, string> } | null {
  const description = [invoice.supplier, ...lines.map((line) => line.description)].map((text) => text?.trim()).filter(Boolean).join(", ").replace(/\s+/g, " ").slice(0, 500);
  const usable = headings.filter((heading) => heading.isActive && heading.blockedReason === null && groups.includes(heading.group));
  if (!description || usable.length === 0) return null;
  return {
    request: {
      line: { date: invoice.invoiceDate ?? new Date().toISOString().slice(0, 10), description, amountPence: -totalPence(invoice.total) },
      ownerText: "",
      options: usable.map((heading, index) => ({ id: `c${index + 1}`, kind: "category", label: `${heading.displayName} (${heading.group})` })),
      locale,
    },
    categories: Object.fromEntries(usable.map((heading, index) => [`c${index + 1}`, heading.id])),
  };
}

/**
 * Keeps the proposed category with the invoice, so it is there when the owner opens it. It is not the coding and never
 * replaces one, and the invoice's version stays as it was: an owner in the middle of editing it finds nothing changed.
 */
export async function keepProposedCategory(businessId: string, invoiceId: string, headingId: string, invoices: InvoiceRepository): Promise<void> {
  for (let tries = 0; tries < 2; tries += 1) {
    const latest = await invoices.findById(invoiceId as InvoiceId);
    if (!latest || latest.businessId !== businessId || latest.reviewState === "approved" || latest.voidedAt || latest.readerHeadingId === headingId) return;
    try {
      await invoices.updateIfUnchanged({ ...latest, readerHeadingId: headingId }, latest.reviewState, latest.updatedAt);
      return;
    } catch (error) {
      // The owner saved it meanwhile: the proposal goes with what they saved.
      if (!(error instanceof InvoiceError)) throw error;
    }
  }
}

/** A proposal still waiting its turn is not needed once the owner asks: their question goes first in the queue. */
async function dropWaitingProposal(ai: StatementAi, invoiceId: string): Promise<void> {
  if (!(ai instanceof WorkerStatementAi)) return;
  const subject = autoInvoiceSubject(invoiceId);
  const waiting = await ai.queue.activeFor("line_proposal", subject);
  if (waiting?.status === "queued" && autoInvoicePayload(waiting.payload)?.invoice.onlyPropose) await ai.queue.cancel("line_proposal", subject);
}

/**
 * The category the model gives an invoice from who sold it and what its lines say, for a supplier the business has not filed
 * before. It is the question «Por revisar» asks about a bank line, with the same privacy and limits. Null when there is no
 * model, no category to choose from or no usable answer: the owner then chooses. One already proposed when the invoice was
 * read comes back at once.
 */
export async function suggestInvoiceCategory(invoiceId: InvoiceId, locale: "en" | "es", actor: OnboardingActor, dependencies: CategorySuggestionDependencies): Promise<{ headingId: string | null }> {
  const none = { headingId: null };
  const tenancy = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  const actorId = await resolveOnboardingActor(tenancy, actor);
  const invoice = await getInvoice(invoiceId, actorId, dependencies);
  const membership = await createTenantContext(tenancy).getMembership(actorId, invoice.businessId);
  try {
    requireCapability(membership!, "edit_finance");
  } catch {
    throw new InvoiceError(INVOICE_ERROR_CODES.INSUFFICIENT_CAPABILITY);
  }
  if (!dependencies.ai || invoice.reviewState === "approved" || invoice.voidedAt) return none;
  const headings = await (dependencies.headings ?? resolveDefaultHeadingRepository()).listByBusinessId(invoice.businessId);
  const proposed = headings.find((heading) => heading.id === invoice.readerHeadingId && heading.isActive && heading.blockedReason === null);
  if (proposed) return { headingId: proposed.id };
  const { purchases } = await resolvePurchases(dependencies);
  const question = categoryQuestion(invoice, purchases ? await purchases.listInvoiceLines(invoice.businessId, invoice.id) : [], headings, PURCHASE_GROUPS, locale);
  if (!question) return none;
  if (!(await (dependencies.aiLimiter ?? createReviewAiRateLimiter()).limit(invoice.businessId)).success) return none;
  try {
    await dropWaitingProposal(dependencies.ai, invoice.id);
    const answer = await dependencies.ai.proposeForLine(question.request, { businessId: invoice.businessId });
    const headingId = Object.hasOwn(question.categories, answer.optionId) ? question.categories[answer.optionId] : null;
    if (headingId) await keepProposedCategory(invoice.businessId, invoice.id, headingId, dependencies.invoices ?? resolveDefaultInvoiceRepository());
    return { headingId };
  } catch (error) {
    if (!(error instanceof StatementAiUnavailableError) && !(error instanceof StatementAiConfigurationError)) throw error;
    return none;
  }
}
