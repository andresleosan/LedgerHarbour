import { notFound } from "next/navigation";

import UiKitGallery from "./UiKitGallery";

export const dynamic = "force-dynamic";

/** A live reference of every shared primitive in every state, inside the real shell. Hidden unless the e2e harness or dev mode is on. */
export default function UiKitPage() {
  if (process.env.LEDGERHARBOUR_PLAYWRIGHT_HARNESS !== "true" && process.env.NODE_ENV !== "development") notFound();
  return <UiKitGallery />;
}
