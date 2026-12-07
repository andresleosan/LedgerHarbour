import type { PackBuilder } from "../builder";
import { gstReturnBuilder } from "./gst-return";
import { FILING_ERROR_CODES, FilingError, type PackKind } from "../types";

const BUILDERS: Partial<Record<PackKind, PackBuilder>> = {
  gst_return: gstReturnBuilder,
};

/** The builder of a kind. A kind whose builder is not written yet refuses to build. */
export function builderFor(kind: PackKind): PackBuilder {
  const builder = BUILDERS[kind];
  if (!builder) throw new FilingError(FILING_ERROR_CODES.KIND_NOT_BUILT, { kind });
  return builder;
}
