import { LedgerError, type JournalLineInput, type PostingInput } from "./contract";

function lineSignature(line: JournalLineInput): string {
  return JSON.stringify([line.account, line.debitPence, line.creditPence, line.contactId ?? null, line.gstTreatment ?? null, line.gstSide ?? null, line.memo ?? null]);
}

/** Two sets of lines are the same posting when they hold the same lines in any order. */
export function sameLines(left: JournalLineInput[], right: JournalLineInput[]): boolean {
  if (left.length !== right.length) return false;
  const a = left.map(lineSignature).sort();
  const b = right.map(lineSignature).sort();
  return a.every((value, index) => value === b[index]);
}

/** Lines are whole pence, exactly one side per line, and debits equal credits. */
export function validatePosting(input: PostingInput): void {
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new LedgerError("EMPTY_ENTRY");
  let debit = 0;
  let credit = 0;
  for (const line of input.lines) {
    const { debitPence, creditPence } = line;
    const valid = Number.isSafeInteger(debitPence) && Number.isSafeInteger(creditPence)
      && debitPence >= 0 && creditPence >= 0 && (debitPence === 0) !== (creditPence === 0);
    if (!valid) throw new LedgerError("UNBALANCED");
    debit += debitPence;
    credit += creditPence;
  }
  if (debit !== credit) throw new LedgerError("UNBALANCED");
}
