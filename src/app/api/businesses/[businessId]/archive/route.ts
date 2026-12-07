import { buildBusinessArchive } from "../../../../../modules/experience/archive";
import { currentActorId, experienceErrorResponse, identityRequired } from "../../../../../modules/experience/route-support";
import { runtimeExperienceDependencies } from "../../../../../modules/experience/runtime";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** CTL-4: the whole archive of the business, as one ZIP, for the owner. */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const deps = await runtimeExperienceDependencies();
    const archive = await buildBusinessArchive((await context.params).businessId as BusinessId, actor, { tenancy: deps.tenancy, documents: deps.documents, storage: deps.storage, ledger: deps.ledger });
    return new Response(Buffer.from(archive.bytes), { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${archive.filename}"`, "Cache-Control": "no-store" } });
  } catch (error) { return experienceErrorResponse(error); }
}
