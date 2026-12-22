import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const { errorsIn, FormStep, FormSteps, stepWithError, useFormSteps, withFields } = await import("@/ui/primitives/FormSteps");

const steps = withFields([{ title: "Who?", hint: "" }, { title: "How much?", hint: "One row each" }, { title: "Check", hint: "" }], ["name"], ["amount-", "date"], []);

describe("FormSteps", () => {
  it("gives each step its own errors, one key per row included", () => {
    const errors = { name: "Enter a name", "amount-0": "Enter an amount", "amount-7": "Enter an amount", date: null, form: "Not saved" };
    expect(errorsIn(steps[0], errors)).toEqual({ name: "Enter a name" });
    expect(errorsIn(steps[1], errors)).toEqual({ "amount-0": "Enter an amount", "amount-7": "Enter an amount" });
    expect(errorsIn(steps[2], errors)).toEqual({});
    expect(stepWithError(steps, { "amount-7": "Enter an amount" })).toBe(1);
    // An error of the whole form belongs to no step: it stays with the last button.
    expect(stepWithError(steps, { form: "Not saved" })).toBe(-1);
  });

  function Form({ enabled }: { enabled?: boolean }) {
    const flow = useFormSteps({ steps, formRef: { current: null }, errors: {}, validate: () => ({}), onErrors: () => undefined, enabled });
    return <form><FormSteps flow={flow} end={<button type="submit">Save</button>}><FormStep n={0}><input name="name" /></FormStep><FormStep n={[1, 2]}><input name="amount" /></FormStep></FormSteps></form>;
  }

  it("keeps every field and the button in the page, whatever the step", () => {
    const html = renderToStaticMarkup(<Form />);
    expect(html).toContain("Step 1 of 3");
    expect(html).toContain("Who?");
    expect(html).not.toContain("How much?");
    for (const part of ['name="name"', 'name="amount"', ">Save<", ">Continue<"]) expect(html).toContain(part);
  });

  it("is the plain form when the steps are off", () => {
    const html = renderToStaticMarkup(<Form enabled={false} />);
    expect(html).not.toContain("Step 1");
    expect(html).not.toContain("Continue");
    expect(html).toContain(">Save<");
  });
});
