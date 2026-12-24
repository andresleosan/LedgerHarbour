import { describe, expect, it } from "vitest";

import { standardChart } from "../../../src/modules/ledger/standard-chart";
import { accountName } from "../../../src/ui/labels/account-name";
import { messages } from "../../../src/i18n/config";

describe("account names", () => {
  it("names every account the app gives in the reader's language, and leaves the owner's words alone", () => {
    for (const account of [...standardChart("company"), ...standardChart("sole_trader")]) {
      expect(accountName(account, "en")).toBe(account.name);
      expect(accountName(account, "es"), account.key).toBe((messages.es.ui.labels.accountKey as Record<string, string>)[account.key]);
    }
    expect(accountName({ key: "expense.travel", name: "Trips to France" }, "es")).toBe("Trips to France");
    expect(accountName({ key: "custom.flowers", name: "Flowers" }, "es")).toBe("Flowers");
  });
});
