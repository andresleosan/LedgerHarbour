type HeadingGroup = "income" | "cost_of_sales" | "expenses" | "assets" | "liabilities" | "equity";
interface SuggestAccount { key: string; name: string; type: string; isActive: boolean }

const TYPE_OF: Record<HeadingGroup, string> = { income: "income", cost_of_sales: "cost_of_sales", expenses: "expense", assets: "asset", liabilities: "liability", equity: "equity" };

const RULES: Array<{ group: HeadingGroup; words: string[]; account: string }> = [
  { group: "income", words: ["sales", "ventas"], account: "income.sales" },
  { group: "income", words: ["refunds", "returns", "discounts", "devoluciones", "descuentos"], account: "income.refunds" },
  { group: "income", words: ["sundry income", "other income", "otros ingresos"], account: "income.other" },
  { group: "cost_of_sales", words: ["stock bought", "purchases", "compras", "mercancia"], account: "cos.purchases" },
  { group: "expenses", words: ["phone", "telephone", "stationery", "postage", "cleaning", "telefono", "papeleria", "limpieza"], account: "expense.office" },
  { group: "expenses", words: ["premises", "rent", "rates", "electricity", "heating", "alquiler", "luz", "calefaccion"], account: "expense.premises" },
  { group: "expenses", words: ["staff", "wages", "salaries", "sueldos", "salarios"], account: "expense.wages" },
  { group: "expenses", words: ["accountant", "accountancy", "legal", "contable", "abogado"], account: "expense.professional_fees" },
  { group: "expenses", words: ["bank charges", "comisiones del banco"], account: "expense.bank_charges" },
  { group: "expenses", words: ["repairs", "reparaciones"], account: "expense.repairs" },
  { group: "expenses", words: ["fuel", "petrol", "combustible", "gasolina"], account: "expense.motor_fuel" },
  { group: "expenses", words: ["travel", "viajes"], account: "expense.travel" },
  { group: "equity", words: ["capital"], account: "owner_capital" },
  { group: "equity", words: ["drawings", "retiradas"], account: "owner_drawings" },
];

const normal = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The line of the accounts a category most likely goes to: the one with its name, or the one its words point to. Null when nothing fits, or two do. */
export function suggestAccount(heading: { displayName: string; group: HeadingGroup }, accounts: readonly SuggestAccount[]): string | null {
  const name = normal(heading.displayName);
  const usable = accounts.filter((account) => account.isActive && !account.key.startsWith("bank:") && account.type === TYPE_OF[heading.group]);
  const same = usable.find((account) => normal(account.name) === name);
  if (same) return same.key;
  const rules = RULES.filter((rule) => rule.group === heading.group && rule.words.some((word) => ` ${name} `.includes(` ${word} `)));
  return rules.length === 1 && usable.some((account) => account.key === rules[0].account) ? rules[0].account : null;
}
