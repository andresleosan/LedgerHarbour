import { it, expect, vi } from "vitest";
import { proposeLine } from "../src/pipelines/proposal.ts";
import type { LineProposalInput } from "../src/contract.ts";
const input: LineProposalInput = {
  line: { date: "2026-01-01", description: "CARD", amountPence: -125 },
  ownerText: "papel",
  options: [{ id: "c1", kind: "category", label: "Office" }],
  locale: "es",
  privacy: "local",
};
it("only proposes a supplied option in the owner's language", async () => {
  const answer = {
    optionId: "c1",
    reason: "Papel de oficina",
    ruleText: "CARD",
  };
  const completeJson = vi
    .fn()
    .mockResolvedValueOnce(answer)
    .mockResolvedValueOnce({ ...answer, optionId: "c2" });
  const deps = {
    llm: { supportsImages: false, completeJson },
    ctx: {
      signal: new AbortController().signal,
      progress: vi.fn(),
      betweenSteps: vi.fn(),
    },
  };
  expect(await proposeLine(input, deps)).toEqual({
    ...answer,
    source: "local",
    externalPending: false,
  });
  const sent = completeJson.mock.calls[0][0];
  expect(sent.schema.properties.optionId.enum).toEqual(["c1"]);
  expect(sent.system).toMatch(/Write reason in Spanish\.$/);
  expect(sent.user).toContain("c1 | category | Office");
  expect(sent.user).toContain("papel");
  expect(sent.user).toContain("-1.25");
  await expect(proposeLine(input, deps)).rejects.toMatchObject({
    reason: "invalid_answer",
  });
});
