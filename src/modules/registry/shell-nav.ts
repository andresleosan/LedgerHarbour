import { messages, type SupportedLocale } from "../../i18n/config";
import type { ProfileReader } from "../profile/contract";
import type { BusinessId } from "../tenancy/types";
import { MAX_MOBILE_NAV_ITEMS, registry } from "./index";
import type { NavItem, Registration } from "./contract";

/** What the client shell needs: plain data, with the label already resolved and `visible()` already applied. */
export interface ShellNavItem {
  key: string;
  href: string;
  label: Record<SupportedLocale, string>;
  icon: string;
  order: number;
  mobile: boolean;
}

function lookup(locale: SupportedLocale, labelKey: string): string {
  let node: unknown = messages[locale];
  for (const part of labelKey.split(".")) node = (node as Record<string, unknown> | undefined)?.[part];
  return typeof node === "string" ? node : labelKey;
}

function toShellItem(item: NavItem, mobile: boolean): ShellNavItem {
  return { key: item.key, href: item.href, label: { en: lookup("en", item.labelKey), es: lookup("es", item.labelKey) }, icon: item.icon, order: item.order, mobile };
}

/**
 * The registry's nav items each business's profile may see, in order, as data the client shell can render.
 * Only the first five items flagged `mobile` keep the flag. Nothing is read when no item is registered.
 */
export async function shellNavForBusinesses(
  businessIds: readonly BusinessId[],
  profiles: ProfileReader,
  date: string,
  source: Registration = registry,
): Promise<Record<string, ShellNavItem[]>> {
  const result: Record<string, ShellNavItem[]> = {};
  if (source.navItems.length === 0) return result;
  for (const businessId of businessIds) {
    const profile = await profiles.profileAt(businessId, date);
    let mobileLeft = MAX_MOBILE_NAV_ITEMS;
    result[businessId] = source.navItems
      .filter((item) => item.visible(profile))
      .map((item) => {
        const mobile = item.mobile && mobileLeft > 0;
        if (mobile) mobileLeft -= 1;
        return toShellItem(item, mobile);
      });
  }
  return result;
}
