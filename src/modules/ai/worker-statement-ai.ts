import { randomUUID } from "node:crypto";

import type { LineProposalInput, LineProposalOutput, PrivacyMode } from "../worker/contract";
import { readerScope } from "../worker/private-names";
import { PROPOSAL_WAIT_MS, type WorkerQueue } from "../worker/queue";
import {
  StatementAiConfigurationError,
  StatementAiUnavailableError,
  type LineProposal,
  type LineProposalRequest,
  type LineProposalScope,
  type StatementAi,
  type StatementReading,
} from "./statement-ai-contract";

/**
 * LH-082: «Por revisar» answered by the local reader. The question waits in the queue for at most PROPOSAL_WAIT_MS; the
 * queue drops it once the job ends. Statements do not come through here: they are queued as readings of their own.
 */
export class WorkerStatementAi implements StatementAi {
  constructor(
    private readonly queue: WorkerQueue,
    /** LH-082: the business's reader privacy (worker/privacy.ts); "local" unless told otherwise. */
    private readonly privacyOf: (businessId: string) => Promise<PrivacyMode> = async () => "local",
    /** LH-082: names the reader's masking must never let out (worker/private-names.ts); only asked for in hybrid. */
    private readonly privateNamesOf: (businessId: string) => Promise<string[]> = async () => [],
  ) {}

  async proposeForLine(request: LineProposalRequest, scope?: LineProposalScope): Promise<LineProposal> {
    if (!scope) throw new StatementAiConfigurationError();
    if (!(await this.queue.online())) throw new StatementAiUnavailableError("worker_offline");
    // Cut to the contract's lengths, so the job the reader takes always passes its check.
    const payload: LineProposalInput = {
      line: { date: request.line.date, description: request.line.description.slice(0, 500), amountPence: request.line.amountPence },
      ownerText: request.ownerText.slice(0, 500),
      options: request.options.slice(0, 200).map(({ id, kind, label }) => ({ id, kind, label: label.slice(0, 200) })),
      locale: request.locale,
      privacy: await this.privacyOf(scope.businessId),
    };
    if (payload.privacy === "hybrid") {
      // Only what may leave needs them: the reader keeps its external cache apart per business (scope, an opaque hash,
      // never the id) and masks these names on top of its own list.
      payload.scope = readerScope(scope.businessId);
      const names = (await this.privateNamesOf(scope.businessId).catch(() => [])).filter((name) => name.length >= 2 && name.length <= 120).slice(0, 50);
      if (names.length) payload.privateNames = names;
    }
    const job = await this.queue.enqueue({ businessId: scope.businessId, kind: "line_proposal", subjectId: randomUUID(), payload, ttlMs: PROPOSAL_WAIT_MS });
    const outcome = await this.queue.waitFor(job.id, PROPOSAL_WAIT_MS);
    if (!outcome.ok) throw new StatementAiUnavailableError(outcome.failure);
    // The queue has checked the shape; only an option from this request's list is an answer.
    const answer = outcome.output as LineProposalOutput;
    if (!request.options.some((option) => option.id === answer.optionId)) throw new StatementAiUnavailableError("outside_options");
    return { optionId: answer.optionId, reason: answer.reason, ruleText: answer.ruleText, source: answer.source, externalPending: answer.externalPending };
  }

  async readStatement(): Promise<StatementReading> {
    throw new StatementAiUnavailableError("queued_reader");
  }
}
