import type { StatementReadingOutput } from "../contract.ts";
import { UnreadableDocumentError } from "../types.ts";

const pounds = /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/;
function pence(text: string) {
  if (!pounds.test(text)) throw new UnreadableDocumentError();
  return BigInt(text.replace(/[,.]/g, ""));
}

// Prefer the literal PDF columns only for layouts we can identify unambiguously.
// For other layouts never turn punctuation or a bare sign into a monetary value.
export function verifyStatementPage(
  part: Omit<StatementReadingOutput, "warnings">,
  text: string | null,
) {
  const page = part.pages[0];
  const rows = text?.split("\n") ?? [];
  const header = rows.findIndex((r) =>
    /^date\s+description\s+amount\s+balance$/i.test(r),
  );
  const start = rows
    .find((r) => /^opening balance\s+(?:GBP\s+)?[+\d-]/i.test(r))
    ?.split(/\s+/)
    .at(-1);
  const end = rows.findIndex((r) =>
    /^closing balance\s+(?:GBP\s+)?[+\d-]/i.test(r),
  );
  if (header >= 0 && start && end > header) {
    const lines = rows
      .slice(header + 1, end)
      .map((r) => r.trim().split(/\s{2,}/));
    if (
      lines.length &&
      lines.every(
        (c) => c.length === 4 && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(c[0]),
      )
    ) {
      let balance = pence(start);
      const closing = rows[end].trim().split(/\s+/).at(-1)!;
      page.lines = lines.map(([date, description, amount, printed]) => {
        balance += pence(amount);
        if (balance !== pence(printed)) throw new UnreadableDocumentError();
        return { date, description, amount, balance: printed };
      });
      if (balance !== pence(closing)) throw new UnreadableDocumentError();
      part.openingBalance = page.openingBalance = start;
      part.closingBalance = page.closingBalance = closing;
    }
  }
  const money = [
    part.openingBalance,
    part.closingBalance,
    page.openingBalance,
    page.closingBalance,
    ...page.lines.flatMap((l) => [l.amount, l.balance]),
  ];
  if (
    money.some(
      (v) =>
        v !== "" &&
        !/^(?:[+\-−]?\s*[£$€]?\s*|\()[0-9]+(?:[., '\u00a0][0-9]+)*(?:\)|\s*(?:CR|DR))?$/i.test(
          v.trim(),
        ),
    ) ||
    page.lines.some((l) => !l.amount.trim())
  )
    throw new UnreadableDocumentError();
  if (
    pounds.test(page.openingBalance) &&
    pounds.test(page.closingBalance) &&
    page.lines.length &&
    page.lines.every((l) => pounds.test(l.amount))
  ) {
    const total = page.lines.reduce(
      (sum, line) => sum + pence(line.amount),
      pence(page.openingBalance),
    );
    if (total !== pence(page.closingBalance))
      throw new UnreadableDocumentError();
  }
}
