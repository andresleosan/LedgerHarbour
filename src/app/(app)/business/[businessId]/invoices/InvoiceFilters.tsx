"use client";

import { useRouter } from "next/navigation";

import { Chips } from "@/ui/primitives";

export interface InvoiceFilterOption { value: string; label: string; href: string }

/**
 * The status chips of the supplier invoice list. The filter lives in the URL (?status=), and a chip replaces
 * the address instead of adding to it, so Back leaves the page instead of stepping through filters.
 */
export default function InvoiceFilters({ label, options, value }: { label: string; options: InvoiceFilterOption[]; value: string }) {
  const router = useRouter();
  return (
    <Chips
      label={label}
      labelHidden
      options={options.map(({ value: optionValue, label: optionLabel }) => ({ value: optionValue, label: optionLabel }))}
      value={value}
      onChange={(next) => {
        const target = options.find((option) => option.value === next);
        if (target) router.replace(target.href);
      }}
    />
  );
}
