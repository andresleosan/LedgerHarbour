import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { messages } from "@/i18n/config";
import { resolveLocale } from "@/i18n/locale";
import LocaleSync from "@/ui/shell/LocaleSync";
import "@/ui/styles/tokens.css";
import "@/ui/styles/base.css";
import "@/ui/styles/shell.css";
import "@/ui/styles/primitives.css";
import "@/ui/styles/platform.css";
import "@/ui/styles/legacy.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // The keyboard makes the page shorter instead of covering the button at its foot. Safari does not know it and ignores it.
  interactiveWidget: "resizes-content",
  themeColor: "#f7f8f5",
  colorScheme: "light",
};

async function requestLocale() {
  return resolveLocale((await headers()).get("x-lh-locale"));
}

export async function generateMetadata(): Promise<Metadata> {
  const copy = messages[await requestLocale()].ui.meta;
  return { title: copy.title, description: copy.description };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const locale = await requestLocale();
  return (
    <html lang={locale}>
      <body>
        <Suspense fallback={null}><LocaleSync /></Suspense>
        {children}
      </body>
    </html>
  );
}
