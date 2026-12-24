import { messages, type SupportedLocale } from "../../i18n/config";
import type { ProfileReader } from "../profile/contract";
import type { BusinessId } from "../tenancy/types";
import { registry } from "./index";
import type { NavItem, Registration } from "./contract";

/** What the client shell needs: plain data, with the label already resolved and `visible()` already applied. */
export interface ShellNavItem {
  key: string;
  href: string;
  label: Record<SupportedLocale, string>;
  icon: string;
  order: number;
}

function lookup(locale: SupportedLocale, labelKey: string): string {
  let node: unknown = messages[locale];
  for (const part of labelKey.split(".")) node = (node as Record<string, unknown> | undefined)?.[part];
  return typeof node === "string" ? node : labelKey;
}

function toShellItem(item: NavItem): ShellNavItem {
  return { key: item.key, href: item.href, label: { en: lookup("en", item.labelKey), es: lookup("es", item.labelKey) }, icon: item.icon, order: item.order };
}

/**
 * The registry's nav items each business's profile may see, in order, as data the client shell can render.
 * Nothing is read when no item is registered.
 */
export async function shellNavForBusinesses(
  businessIds: readonly BusinessId[],
  profiles: ProfileReader,
  date: string,
  source: Registration = registry,
): Promise<Record<string, ShellNavItem[]>> {
  const result: Record<string, ShellNavItem[]> = {};
  if (source.navItems.length === 0) return result;
  const read = await Promise.all(businessIds.map((businessId) => profiles.profileAt(businessId, date)));
  for (const [index, businessId] of businessIds.entries()) result[businessId] = source.navItems.filter((item) => item.visible(read[index])).map(toShellItem);
  return result;
}
