import { expect, it } from "vitest";

import { incompleteText } from "../../../src/modules/experience/ui/incomplete-text";

it("gives each cause its own words and only leads where the reader can put it right", () => {
  expect(incompleteText({ fix: "link_headings", count: 12 }, "en")).toEqual({
    text: "12 categories from your accountant's workbook are not linked, so some money is missing here", note: "What you recorded before linking is still left out.", path: "/settings/chart",
  });
  expect(incompleteText({ fix: "link_headings", count: 1 }, "es")).toEqual({
    text: "Falta por enlazar 1 categoría del libro de tu contable: aquí falta dinero", note: "Lo que anotaste antes de enlazar sigue fuera.", path: "/settings/chart",
  });
  expect(incompleteText({}, "en")).toEqual({ text: "Some payments have no category yet, so these figures will change", path: "/movements/review" });
  // Neither of these is in the owner's hands from a page: no link that leads to an empty one.
  for (const locale of ["en", "es"] as const) {
    const behind = incompleteText({ fix: "books_behind" }, locale);
    const unknown = incompleteText(null, locale);
    expect([behind.path, unknown.path]).toEqual([undefined, undefined]);
    expect(behind.text).not.toBe(unknown.text);
  }
});
