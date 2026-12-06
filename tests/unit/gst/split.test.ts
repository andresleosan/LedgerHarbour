import { describe, expect, it } from "vitest";

import { splitGst } from "../../../src/modules/gst/contract";
import { defaultProfile, type ProfileAt } from "../../../src/modules/profile/contract";

const registered: ProfileAt = { ...defaultProfile(), gst: { ...defaultProfile().gst, registered: true } };

describe("splitGst", () => {
  it("is not registered: all net, no GST (GST-11)", async () => {
    await expect(splitGst({ profile: defaultProfile(), date: "2026-06-01", treatment: "standard", grossPence: 10500 })).resolves.toEqual({ netPence: 10500, gstPence: 0 });
  });

  it("registered and standard: gross times rate over one plus rate", async () => {
    await expect(splitGst({ profile: registered, date: "2026-12-06", treatment: "standard", grossPence: 10500 })).resolves.toEqual({ netPence: 10000, gstPence: 500 });
  });

  it("registered and standard: the document's own GST wins", async () => {
    await expect(splitGst({ profile: registered, date: "2026-12-06", treatment: "standard", grossPence: 10500, documentGstPence: 499 })).resolves.toEqual({ netPence: 10001, gstPence: 499 });
  });

  it("every other treatment carries no GST", async () => {
    for (const treatment of ["zero_rated", "exempt", "outside_scope", "import_goods", "reverse_charge_services", "ise_supply", "unregistered_supplier"] as const) {
      await expect(splitGst({ profile: registered, date: "2026-12-06", treatment, grossPence: 10500 })).resolves.toEqual({ netPence: 10500, gstPence: 0 });
    }
  });

  it("rounds half away from zero and keeps net plus GST equal to gross, including credit notes", async () => {
    const positive = await splitGst({ profile: registered, date: "2026-12-06", treatment: "standard", grossPence: 1050 + 1 });
    expect(positive.netPence + positive.gstPence).toBe(1051);
    const credit = await splitGst({ profile: registered, date: "2026-12-06", treatment: "standard", grossPence: -10500 });
    expect(credit).toEqual({ netPence: -10000, gstPence: -500 });
  });

  it("reads the rate for the date, so a date before the first rule row is refused", async () => {
    await expect(splitGst({ profile: registered, date: "2025-12-31", treatment: "standard", grossPence: 10500 })).rejects.toMatchObject({ name: "RuleMissingError" });
  });
});
