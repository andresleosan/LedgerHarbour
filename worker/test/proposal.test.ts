import { it, expect, vi } from "vitest";
import { createProposalPipeline, proposeLine } from "../src/pipelines/proposal.ts";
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
  // The engine is held to the limits the answer is checked against.
  expect(sent.schema.properties.reason).toMatchObject({ minLength: 1, maxLength: 300 });
  expect(sent.schema.properties.ruleText).toMatchObject({ maxLength: 200 });
  expect(sent.system).toMatch(/Write reason in Spanish\.$/);
  expect(sent.user).toContain("c1 | category | Office");
  expect(sent.user).toContain("papel");
  expect(sent.user).toContain("-1.25");
  await expect(proposeLine(input, deps)).rejects.toMatchObject({
    reason: "invalid_answer",
  });
});

function noModel() {
  const completeJson = vi.fn();
  return {
    completeJson,
    deps: {
      llm: { supportsImages: false, completeJson },
      ctx: {
        signal: new AbortController().signal,
        progress: vi.fn(),
        betweenSteps: vi.fn(),
      },
    },
  };
}
const business: LineProposalInput["options"] = [
  { id: "u", kind: "category", label: "Utilities" },
  { id: "t", kind: "category", label: "Travel" },
  { id: "o", kind: "category", label: "Other expenses" },
  { id: "x", kind: "owner_out", label: "Owner drawings" },
];

it("the local concept table answers a clear line without calling the model", async () => {
  const { deps, completeJson } = noModel();
  const answer = await proposeLine(
    {
      ...input,
      line: { ...input.line, description: "JERSEY ELECTRICITY DD 0044" },
      ownerText: "",
      options: business,
    },
    deps,
  );
  expect(answer).toMatchObject({ optionId: "u", source: "table", externalPending: false });
  expect(answer.reason).toContain("Utilities");
  expect(completeJson).not.toHaveBeenCalled();
});

it("the table steps aside when the concept or the option is ambiguous, or money comes in", async () => {
  const cases: LineProposalInput[] = [
    // Dos conceptos en la misma línea.
    { ...input, line: { ...input.line, description: "taxi and hotel" }, ownerText: "", options: business },
    // La descripción y el dueño dicen cosas distintas.
    { ...input, line: { ...input.line, description: "electricity" }, ownerText: "train ticket", options: business },
    // Dos opciones encajan con el mismo concepto.
    {
      ...input,
      line: { ...input.line, description: "Electricity bill" },
      ownerText: "",
      options: [...business, { id: "e", kind: "category", label: "Electricity and power" }],
    },
    // Una entrada de dinero nunca la resuelve la tabla.
    { ...input, line: { ...input.line, description: "Electricity refund", amountPence: 500 }, ownerText: "", options: business },
  ];
  for (const request of cases) {
    const { deps, completeJson } = noModel();
    completeJson.mockResolvedValueOnce({ optionId: "o", reason: "Dudoso", ruleText: "" });
    expect(await proposeLine(request, deps)).toMatchObject({ source: "local" });
    expect(completeJson).toHaveBeenCalledTimes(1);
  }
});

it("without an egress boundary a hybrid request stays local", async () => {
  const { deps, completeJson } = noModel();
  completeJson.mockResolvedValue({ optionId: "o", reason: "Otros", ruleText: "" });
  expect(
    await createProposalPipeline()({ ...input, options: business, privacy: "hybrid" }, deps),
  ).toMatchObject({ source: "local", externalPending: false });
  expect(completeJson).toHaveBeenCalledTimes(1);
});
