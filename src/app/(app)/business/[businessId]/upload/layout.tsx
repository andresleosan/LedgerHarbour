import type { ReactNode } from "react";

import { viewerCanEdit } from "../_money/viewer-access";
import { UploadNotAllowed } from "./UploadNotAllowed";

/** Who may only look is told so here: every upload would be refused by the server. */
export default async function UploadLayout({ children, params }: { children: ReactNode; params: Promise<{ businessId: string }> }) {
  return await viewerCanEdit((await params).businessId) ? children : <UploadNotAllowed />;
}
