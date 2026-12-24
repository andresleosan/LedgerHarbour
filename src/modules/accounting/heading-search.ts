import type { AccountHeading } from "./heading-service";

/**
 * What people call the things each standard category is for, in both languages: an owner types "leche" or "petrol", not the
 * name an accountant gave it. The order is the everyday one, the categories most businesses use first.
 */
const EVERYDAY: Record<string, string> = {
  "income.sales": "clientes cobros recaudacion caja customers takings till",
  "cos.purchases": "comida bebida leche cafe pan harina verdura fruta carne pescado ingredientes existencias genero productos materiales proveedor embalaje envases food drink milk coffee bread flour vegetables fruit meat fish groceries ingredients stock products materials supplies packaging",
  "expense.premises": "local renta electricidad agua gas gasoleo parroquia basura licencia seguro electricity water oil parish waste licence license shop premises",
  "expense.office": "movil internet wifi web software suscripcion ordenador tinta papel sellos detergente publicidad phone mobile broadband website subscription computer ink paper stamps detergent advertising",
  "expense.motor_fuel": "gasolina gasoil diesel petrol coche furgoneta car van",
  "expense.motor_maintenance": "coche furgoneta taller ruedas neumaticos itv car van garage tyres service",
  "expense.motor_insurance": "coche furgoneta poliza car van policy",
  "expense.travel": "avion vuelo barco ferry tren autobus taxi hotel aparcamiento parking flight boat train bus accommodation",
  "expense.wages": "nominas personal empleados trabajadores payroll staff employees subcontractor",
  "expense.professional_fees": "contable gestor asesor abogado consultor accountant bookkeeper lawyer solicitor consultant adviser",
  "expense.repairs": "arreglo fontanero electricista pintura plumber electrician painting fix",
  "expense.bank_charges": "banco comision bank fee",
  "expense.payment_fees": "datafono tpv tarjeta sumup stripe paypal card terminal reader",
  "expense.leases": "alquiler equipo maquina renting leasing equipment machine hire",
  "expense.other": "formacion curso ropa uniforme regalo donacion training course clothing uniform gift donation",
};
const RANK = new Map(Object.keys(EVERYDAY).map((key, index) => [key, index]));

/** Folds case and accents, so "cafe" finds "Café". */
export const foldText = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Whether a category's name, its group or an everyday word for it has what was typed. */
export function headingMatches(heading: Pick<AccountHeading, "displayName" | "templateValue">, typed: string, groupLabel: string): boolean {
  const wanted = foldText(typed.trim());
  return foldText(heading.displayName).includes(wanted) || foldText(groupLabel).includes(wanted)
    || (EVERYDAY[heading.templateValue] ?? "").split(" ").some((word) => word.startsWith(wanted));
}

/** The owner's own categories and the accountant's as they come, then the standard ones from the most common to the least. */
export function everydayOrder<Heading extends Pick<AccountHeading, "templateValue">>(headings: readonly Heading[]): Heading[] {
  const rank = (heading: Heading) => RANK.get(heading.templateValue) ?? (/^(income|cos|expense)\./.test(heading.templateValue) ? RANK.size : -1);
  return [...headings].sort((left, right) => rank(left) - rank(right));
}
