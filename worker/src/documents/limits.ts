// What a document may ask of this PC. Numbers measured in docs/aislamiento-documentos.md.
// No imports: the process that opens documents loads this file too.

const MB = 1024 * 1024;

/** The app's own limit for an upload. */
export const MAX_DOCUMENT_BYTES = 10 * MB;
/** One picture, by the size its header declares: 4 bytes a pixel once decoded. */
export const MAX_PIXELS = 100_000_000;
/** One stream that is not a picture (drawing orders, fonts), once decompressed, and all of them together. */
export const MAX_STREAM_BYTES = 24 * MB;
export const MAX_STREAMS_BYTES = 96 * MB;
/** Text of one page: a full statement page has about 600 cells and 6000 characters. */
export const MAX_PAGE_CELLS = 20_000;
export const MAX_PAGE_CHARS = 200_000;

/** One step (opening, drawing one page, one picture), and what a whole document may take: a base and so much a page. */
export const STEP_MS = 20_000;
export const DOCUMENT_BASE_MS = 25_000;
export const DOCUMENT_PAGE_MS = 5_000;
/** Memory of the whole process, and of its JavaScript alone. */
export const MAX_PROCESS_BYTES = 1536 * MB;
export const MAX_HEAP_MB = 768;
/** The largest message either way: a page drawn at 1400 px is under 8 MB even without compression. */
export const MAX_MESSAGE_BYTES = 32 * MB;
