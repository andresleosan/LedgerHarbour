import type { LineProposal, LineProposalRequest, StatementAi, StatementReading, StatementReadRequest } from "./statement-ai-contract";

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

export type FakeReading = (request: StatementReadRequest) => StatementReading | Promise<StatementReading>;

/** An invented two-page statement that adds up (D9), for the browser harness. Bank, numbers and payees are made up. */
export function inventedReading(): StatementReading {
  return {
    bankName: "Banco Ejemplo",
    accountNumber: "40001234567821",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    openingBalance: "1250.00",
    closingBalance: "1278.30",
    pages: [
      { page: 1, openingBalance: "1250.00", closingBalance: "1187.70", lines: [
        { date: "2026-11-03", description: "TPV 4471 ISLAND FUEL NORTH", amount: "-62.30", balance: "1187.70" },
      ] },
      { page: 2, openingBalance: "1187.70", closingBalance: "1278.30", lines: [
        { date: "2026-11-12", description: "HARBOUR CAFE CARD TAKINGS", amount: "98.10", balance: "1285.80" },
        { date: "2026-11-28", description: "MONTHLY ACCOUNT FEE", amount: "-7.50", balance: "1278.30" },
      ] },
    ],
  };
}

/** The browser harness's reading: the invented statement, with one amount misread when the PDF holds the word "misread". */
export function harnessReading(request: StatementReadRequest): StatementReading {
  const reading = inventedReading();
  if (Buffer.from(request.pdf).includes("misread")) reading.pages[1].lines[0].amount = "89.10";
  return reading;
}

/** Stand-in for tests and the browser harness. Tests can script any answer, even a wrong one, to prove the server rejects it. */
export class FakeStatementAi implements StatementAi {
  readonly requests: LineProposalRequest[] = [];
  /** Only the size of each PDF, so a test can see one was sent. */
  readonly readSizes: number[] = [];

  constructor(private readonly answer: FakeAnswer = guess, private readonly reading: FakeReading = harnessReading) {}

  async proposeForLine(request: LineProposalRequest): Promise<LineProposal> {
    this.requests.push(request);
    return this.answer(request);
  }

  async readStatement(request: StatementReadRequest): Promise<StatementReading> {
    this.readSizes.push(request.pdf.byteLength);
    return this.reading(request);
  }
}
