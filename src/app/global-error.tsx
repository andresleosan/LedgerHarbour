"use client";

import { Suspense } from "react";

import { RouteError } from "@/ui/RouteStates";
import "@/ui/styles/tokens.css";
import "@/ui/styles/base.css";
import "@/ui/styles/primitives.css";

/** The last resort, when the root layout itself fails: it draws the whole document, without any detail of the failure. */
export default function GlobalError({ reset }: { reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <main id="main" className="lh-standalone"><Suspense fallback={null}><RouteError reset={reset} /></Suspense></main>
      </body>
    </html>
  );
}
