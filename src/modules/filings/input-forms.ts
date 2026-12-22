import { formatPence, parsePounds } from "../accounting/money";
import type { LegalForm } from "../profile/contract";

/** A field of an owner form. Money is typed in pounds and kept in pence; a percentage is typed as 33.33 and kept in hundredths of a percent. */
export type SimpleField = { name: string; type: "text" | "date" | "pounds" | "percent" | "lines" | "boolean" | "choice"; options?: readonly string[] };
export type FormField = SimpleField | { name: string; type: "rows"; fields: readonly SimpleField[] };

/** What the owner is asked for a pack, by the key it is saved under (see `FILING_INPUT_KEYS`). Client-safe: data only. */
export interface InputForm {
  key: string;
  /** The saved value is the list itself, not an object holding it. */
  root?: "array";
  /** The only kind of business it is for; left out when it is for any. */
  only?: LegalForm;
  fields: readonly FormField[];
}

export const BENEFIT_KIND_OPTIONS = ["company_car", "private_medical", "accommodation", "loan", "other"] as const;

export const INPUT_FORMS: readonly InputForm[] = [
  { key: "class2_contributions", only: "sole_trader", fields: [{ name: "standardPence", type: "pounds" }, { name: "additionalPence", type: "pounds" }] },
  { key: "trading_details", only: "sole_trader", fields: [{ name: "natureOfBusiness", type: "text" }, { name: "tradingAddress", type: "text" }] },
  { key: "assessment", only: "sole_trader", fields: [{ name: "firstPaymentPence", type: "pounds" }, { name: "secondPaymentPence", type: "pounds" }, { name: "balancePence", type: "pounds" }] },
  { key: "partners", only: "partnership", fields: [{ name: "partners", type: "rows", fields: [{ name: "name", type: "text" }, { name: "shareBasisPoints", type: "percent" }] }] },
  { key: "company_accounts", only: "company", fields: [{ name: "signingDirector", type: "text" }, { name: "approvalDate", type: "date" }, { name: "accountingPrinciples", type: "text" }] },
  { key: "corporate_return", only: "company", fields: [{ name: "sicCode", type: "text" }] },
  { key: "benefits_in_kind", root: "array", fields: [{ name: "items", type: "rows", fields: [{ name: "employeeId", type: "text" }, { name: "kind", type: "choice", options: BENEFIT_KIND_OPTIONS }, { name: "description", type: "text" }, { name: "valuePence", type: "pounds" }] }] },
  { key: "manpower_owners", root: "array", fields: [{ name: "items", type: "rows", fields: [{ name: "name", type: "text" }, { name: "socialSecurityNumber", type: "text" }, { name: "residentialStatus", type: "text" }, { name: "over25Hours", type: "boolean" }] }] },
  { key: "annual_confirmation", only: "company", fields: [{ name: "registeredOffice", type: "text" }, { name: "directors", type: "lines" }, { name: "secretary", type: "text" }, { name: "beneficialOwners", type: "lines" }, { name: "members", type: "lines" }, { name: "lastReviewedOn", type: "date" }] },
];

/** What this business can be asked: a business that has changed its legal form still has the sheets of both. Not said yet: everything. */
export function inputFormsFor(legalForms: readonly LegalForm[]): readonly InputForm[] {
  return legalForms.length === 0 ? INPUT_FORMS : INPUT_FORMS.filter((form) => !form.only || legalForms.includes(form.only));
}

export class FormValueError extends Error {
  readonly name = "FormValueError";
  constructor(readonly field: string) {
    super(field);
  }
}

function fromText(field: SimpleField, raw: unknown): unknown {
  const text = typeof raw === "string" ? raw.trim() : raw;
  switch (field.type) {
    case "boolean": return raw === true || raw === "true";
    case "lines": return String(text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
    case "pounds":
    case "percent":
      if (text === "" || text === undefined || text === null) return undefined;
      try { return parsePounds(String(text)); } catch { throw new FormValueError(field.name); }
    case "date":
      if (text === "" || text === undefined || text === null) return undefined;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text))) throw new FormValueError(field.name);
      return text;
    case "choice":
      if (!field.options?.includes(String(text))) throw new FormValueError(field.name);
      return text;
    default: return text === "" || text === undefined || text === null ? undefined : String(text);
  }
}

function toText(field: SimpleField, value: unknown): unknown {
  if (value === undefined || value === null) return field.type === "boolean" ? false : "";
  if (field.type === "pounds" || field.type === "percent") return typeof value === "number" ? formatPence(value) : "";
  if (field.type === "lines") return Array.isArray(value) ? value.join("\n") : "";
  return value;
}

/** Form text to the value that is saved. A field left empty is left out; an unreadable one throws `FormValueError` naming it. */
export function formToValue(form: InputForm, raw: Record<string, unknown>): unknown {
  const out: Record<string, unknown> = {};
  for (const field of form.fields) {
    if (field.type === "rows") {
      const rows = Array.isArray(raw[field.name]) ? (raw[field.name] as Array<Record<string, unknown>>) : [];
      out[field.name] = rows
        .filter((row) => field.fields.some((sub) => String(row[sub.name] ?? "").trim() !== "" && sub.type !== "boolean"))
        .map((row) => Object.fromEntries(field.fields.map((sub) => [sub.name, fromText(sub, row[sub.name])]).filter(([, value]) => value !== undefined)));
    } else {
      const value = fromText(field, raw[field.name]);
      if (value !== undefined) out[field.name] = value;
    }
  }
  return form.root === "array" ? out[form.fields[0].name] : out;
}

/** The saved value back to form text. */
export function valueToForm(form: InputForm, value: unknown): Record<string, unknown> {
  const source = (form.root === "array" ? { [form.fields[0].name]: value } : value ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const field of form.fields) {
    if (field.type === "rows") {
      const rows = Array.isArray(source[field.name]) ? (source[field.name] as Array<Record<string, unknown>>) : [];
      out[field.name] = rows.map((row) => Object.fromEntries(field.fields.map((sub) => [sub.name, toText(sub, row[sub.name])])));
    } else {
      out[field.name] = toText(field, source[field.name]);
    }
  }
  return out;
}
