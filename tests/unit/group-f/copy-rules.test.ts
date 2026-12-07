import { describe, expect, it } from "vitest";

import { messages, supportedLocales } from "../../../src/i18n/config";

const FORBIDDEN = ["Owner Admin", "General Admin", "Administrator", "platform administrator", "lifecycle", "Administrador general", "Administrador propietario"];
const SECTIONS = ["people", "guide", "transfer", "requests", "danger", "projects"] as const;
const ROLES = {
  en: { owner_admin: "Owner", general_admin: "Manager", administrator: "Bookkeeper", accountant: "Accountant", viewer: "Viewer" },
  es: { owner_admin: "Propietario", general_admin: "Gestor", administrator: "Administrativo", accountant: "Contable", viewer: "Solo lectura" },
} as const;

function* strings(node: unknown, path: string): Generator<[string, string]> {
  if (typeof node === "string") yield [path, node];
  else if (node && typeof node === "object") for (const [key, value] of Object.entries(node)) yield* strings(value, `${path}.${key}`);
}

describe("group F copy", () => {
  for (const locale of supportedLocales) {
    it(`uses the owner's words and never the legacy role names in ${locale}`, () => {
      const members = messages[locale].experience.members as unknown as Record<string, unknown>;
      for (const section of SECTIONS) {
        for (const [path, text] of strings(members[section], section)) {
          for (const word of FORBIDDEN) expect(text, `${locale} ${path}`).not.toContain(word);
        }
      }
    });

    it(`keeps members.roles at the five words in ${locale}`, () => {
      expect(messages[locale].experience.members.roles).toEqual(ROLES[locale]);
    });
  }
});
