import { beforeEach, describe, expect, it } from "vitest";

import { basicReaderAvailable, forgetToolAnswers, imageConverterAvailable, imageMagickCommand, toolAvailable } from "../../../src/modules/invoices/tool-probe";

// LH-082: whether the basic reader's tools are installed, asked once a minute at most. No real tool is run here.
describe("tool probe", () => {
  beforeEach(() => forgetToolAnswers());

  it("remembers each answer for a minute", async () => {
    let calls = 0;
    const run = async () => { calls += 1; return true; };
    let now = 0;
    expect(await toolAvailable("tesseract", ["--version"], run, () => now)).toBe(true);
    now = 59_000;
    expect(await toolAvailable("tesseract", ["--version"], run, () => now)).toBe(true);
    expect(calls).toBe(1);
    now = 61_000;
    await toolAvailable("tesseract", ["--version"], run, () => now);
    expect(calls).toBe(2);
  });

  it("a runner that throws counts as missing", async () => {
    expect(await toolAvailable("missing-tool", ["-v"], async () => { throw new Error("spawn failed"); })).toBe(false);
  });

  it("the basic reader needs Tesseract plus Poppler for a PDF, or ImageMagick for a photo", async () => {
    const installed = (names: string[]) => async (command: string) => names.includes(command);
    const im = imageMagickCommand();
    expect(await basicReaderAvailable("application/pdf", installed(["tesseract", "pdfinfo", "pdftoppm"]))).toBe(true);
    forgetToolAnswers();
    expect(await basicReaderAvailable("application/pdf", installed(["tesseract", "pdfinfo"]))).toBe(false);
    forgetToolAnswers();
    expect(await basicReaderAvailable("image/jpeg", installed(["tesseract"]))).toBe(false);
    forgetToolAnswers();
    expect(await basicReaderAvailable("image/jpeg", installed(["tesseract", im]))).toBe(true);
    forgetToolAnswers();
    expect(await basicReaderAvailable("application/pdf", installed(["pdfinfo", "pdftoppm"]))).toBe(false);
    forgetToolAnswers();
    expect(await imageConverterAvailable(installed([im]))).toBe(true);
  });
});
