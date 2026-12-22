import { StatementAiConfigurationError, StatementAiUnavailableError, type StatementAi } from "../ai/statement-ai-contract";
import { parsePounds } from "../accounting/money";
import { requireCapability } from "../permissions/authorize";
import { createReviewAiRateLimiter, type RateLimiter } from "../security/rate-limit";
import { resolveOnboardingActor, defaultOnboardingRepository, type OnboardingActor } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import { resolveDefaultHeadingRepository, type HeadingGroup } from "../accounting/heading-service";
import { getInvoice, INVOICE_ERROR_CODES, InvoiceError, resolvePurchases, type InvoiceDependencies } from "./invoice-service";
import type { InvoiceId } from "./ocr-provider";

/** What a purchase can be filed as: never income, a debt or the owner's capital. */
const PURCHASE_GROUPS: readonly HeadingGroup[] = ["expenses", "cost_of_sales", "assets"];

export type CategorySuggestionDependencies = InvoiceDependencies & { ai: StatementAi | null; aiLimiter?: RateLimiter };

function totalPence(total: string | null): number {
  try {
    const pence = parsePounds(total ?? "");
    return Number.isSafeInteger(pence) && pence !== 0 ? Math.abs(pence) : 1;
  } catch {
    return 1;
  }
}

/**
 * The category the model gives an invoice from who sold it and what its lines say, for a supplier the business has not filed
 * before. It is the question «Por revisar» asks about a bank line, with the same privacy and limits. Null when there is no
 * model, no category to choose from or no usable answer: the owner then chooses. Nothing is stored here.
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
  const { purchases } = await resolvePurchases(dependencies);
  const lines = purchases ? await purchases.listInvoiceLines(invoice.businessId, invoice.id) : [];
  const description = [invoice.supplier, ...lines.map((line) => line.description)].map((text) => text?.trim()).filter(Boolean).join(", ").replace(/\s+/g, " ").slice(0, 500);
  if (!description) return none;
  const headings = (await (dependencies.headings ?? resolveDefaultHeadingRepository()).listByBusinessId(invoice.businessId))
    .filter((heading) => heading.isActive && heading.blockedReason === null && PURCHASE_GROUPS.includes(heading.group));
  if (headings.length === 0) return none;
  if (!(await (dependencies.aiLimiter ?? createReviewAiRateLimiter()).limit(invoice.businessId)).success) return none;
  try {
    const answer = await dependencies.ai.proposeForLine({
      line: { date: invoice.invoiceDate ?? new Date().toISOString().slice(0, 10), description, amountPence: -totalPence(invoice.total) },
      ownerText: "",
      options: headings.map((heading, index) => ({ id: `c${index + 1}`, kind: "category", label: `${heading.displayName} (${heading.group})` })),
      locale,
    }, { businessId: invoice.businessId });
    return { headingId: headings[Number(/^c(\d+)$/.exec(answer.optionId)?.[1]) - 1]?.id ?? null };
  } catch (error) {
    if (!(error instanceof StatementAiUnavailableError) && !(error instanceof StatementAiConfigurationError)) throw error;
    return none;
  }
}
