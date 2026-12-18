import type { LineProposal, LineProposalRequest, StatementAi } from "./statement-ai-contract";

export type FakeAnswer = (request: LineProposalRequest) => LineProposal | Promise<LineProposal>;

const longestWord = (text: string) =>
  text.split(/\s+/).filter((word) => word.replace(/[^\p{L}\p{N}]/gu, "").length >= 5).sort((left, right) => right.length - left.length)[0] ?? "";

/** By default: the first option whose name shares a word with what the owner wrote, else the first category. */
function guess(request: LineProposalRequest): LineProposal {
  const words = request.ownerText.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 4);
  const option = request.options.find((candidate) => words.some((word) => candidate.label.toLowerCase().includes(word)))
    ?? request.options.find((candidate) => candidate.kind === "category")
    ?? request.options[0];
  return {
    optionId: option?.id ?? "",
    reason: request.locale === "es" ? "Propuesta de prueba." : "Test proposal.",
    ruleText: option?.kind === "category" ? longestWord(request.line.description) : "",
  };
}

/** Stand-in for tests and the browser harness. Tests can script any answer, even a wrong one, to prove the server rejects it. */
export class FakeStatementAi implements StatementAi {
  readonly requests: LineProposalRequest[] = [];

  constructor(private readonly answer: FakeAnswer = guess) {}

  async proposeForLine(request: LineProposalRequest): Promise<LineProposal> {
    this.requests.push(request);
    return this.answer(request);
  }
}
