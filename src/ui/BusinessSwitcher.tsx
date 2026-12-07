"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import type { BusinessSummary } from "@/modules/tenancy/portfolio-service";
import { humanLabel } from "@/ui/labels/human-label";
import { Badge } from "@/ui/primitives/Badge";

interface BusinessSwitcherProps {
  businesses: readonly BusinessSummary[];
  locale: "en" | "es";
  activeBusinessId?: string;
  /** Accessible name of the list; the surrounding heading usually already says it. */
  label?: string;
}

/** Every business the user may open: active ones are links to their dashboard, inactive ones are shown but not selectable. */
export default function BusinessSwitcher({ businesses, locale, activeBusinessId, label }: BusinessSwitcherProps) {
  const searchParams = useSearchParams();
  const copy = messages[locale].ui.shell;

  const hrefFor = (businessId: string) => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.set("locale", locale);
    return `/business/${businessId}?${params.toString()}`;
  };

  return (
    <ul className="business-list business-switcher" aria-label={label}>
      {businesses.map((business) => (
        <li className="business-option" key={business.id}>
          {business.isActive ? (
            <Link href={hrefFor(business.id)} aria-current={business.id === activeBusinessId ? "page" : undefined}>
              <span className="business-option-name">{business.name}</span>
              <span className="business-option-meta">
                {humanLabel("role", business.role, locale)}
                <Badge tone="positive">{copy.active}</Badge>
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
    </ul>
  );
}
