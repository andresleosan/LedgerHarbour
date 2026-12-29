"use client";

import Link from "next/link";

import { messages } from "@/i18n/config";
import type { BusinessSummary } from "@/modules/tenancy/portfolio-service";
import { humanLabel } from "@/ui/labels/human-label";
import { Badge } from "@/ui/primitives/Badge";
import { navHref } from "@/ui/shell/nav-model";

interface BusinessSwitcherProps {
  businesses: readonly BusinessSummary[];
  locale: "en" | "es";
  activeBusinessId?: string;
  /** Accessible name of the list; the surrounding heading usually already says it. */
  label?: string;
}

/** Every business the user may open: active ones are links to their dashboard, inactive ones say so and are not selectable. */
export default function BusinessSwitcher({ businesses, locale, activeBusinessId, label }: BusinessSwitcherProps) {
  const copy = messages[locale].ui.shell;

  const hrefFor = (businessId: string) => navHref(`/business/${businessId}`, locale);

  return (
    <ul className="business-list business-switcher" aria-label={label}>
      {businesses.map((business) => (
        <li className="business-option" key={business.id}>
          {business.isActive ? (
            <Link href={hrefFor(business.id)} aria-current={business.id === activeBusinessId ? "page" : undefined}>
              <span className="business-option-name">{business.name}</span>
              <span className="business-option-meta">
                {humanLabel("role", business.role, locale)}
              </span>
            </Link>
          ) : (
            <span className="business-option-disabled" aria-disabled="true">
              <span className="business-option-name">{business.name}</span>
              <span className="business-option-meta">
                {humanLabel("role", business.role, locale)}
                <Badge tone="negative">{copy.inactive}</Badge>
              </span>
            </span>
          )}
        </li>
      ))}
      <li className="business-option"><Link href={navHref("/portfolio", locale)}><span className="business-option-name">{copy.allBusinesses}</span></Link></li>
    </ul>
  );
}
