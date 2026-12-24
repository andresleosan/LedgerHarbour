"use client";

import { RouteError } from "@/ui/RouteStates";

/** The public pages and the first steps: the areas with a shell have their own. */
export default function RouteErrorPage({ reset }: { reset: () => void }) {
  return <main id="main"><RouteError reset={reset} /></main>;
}
