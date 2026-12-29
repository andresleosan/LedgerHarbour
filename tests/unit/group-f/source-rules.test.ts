import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const B = "src/app/(app)/business/[businessId]/";
const FILES = [
  "settings/accounts/AccountsView.tsx", "settings/categories/CategoriesView.tsx", "settings/chart/ChartView.tsx",
  "settings/currencies/CurrenciesView.tsx", "settings/danger-zone/DangerZoneView.tsx", "settings/members/MembersView.tsx",
  "settings/members/InvitationsSection.tsx", "settings/workbook/WorkbookView.tsx", "members/JoinRequestsView.tsx", "projects/ProjectsView.tsx",
  "settings/_lib/InlineRename.tsx", "settings/_lib/HeadingsList.tsx", "settings/categories/OldInvoiceLabels.tsx", "settings/_lib/settings.module.css",
].map((file) => B + file);

const FORBIDDEN: Array<[string, RegExp]> = [
  ["window.confirm", /window\.confirm/], ["window.prompt", /window\.prompt/], ["<style", /<style/], ["<main", /<main/],
  ["experience.module.css", /experience\.module\.css/], ["page-card", /page-card/], ["secondary-button", /secondary-button/],
  ["primary-button", /primary-button/], ["a hex colour", /#[0-9a-fA-F]{3,8}\b/],
];

describe("group F files follow the foundation rules", () => {
  for (const file of FILES) {
    it(`${file.slice(B.length)} exists and is clean`, () => {
      expect(existsSync(file)).toBe(true);
      const source = readFileSync(file, "utf8");
      for (const [name, pattern] of FORBIDDEN) expect(source, name).not.toMatch(pattern);
    });
  }
});
