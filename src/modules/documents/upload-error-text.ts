import type { messages } from "../../i18n/config";

/** Why a file was not taken, by the server's code: the key of its sentence in the `documents` messages. */
export const UPLOAD_ERROR_KEYS = {
  EMPTY_DOCUMENT: "emptyError", DOCUMENT_TOO_LARGE: "sizeError", UPLOAD_REQUEST_TOO_LARGE: "sizeError", INVALID_UPLOAD_METADATA: "metadataError",
  UNSUPPORTED_DOCUMENT_FORMAT: "formatError", DOCUMENT_MIME_EXTENSION_MISMATCH: "metadataMismatchError", DOCUMENT_SIGNATURE_MISMATCH: "corruptError",
  DOCUMENT_PASSWORD_PROTECTED: "passwordError", DOCUMENT_TOO_MANY_PAGES: "pagesError", DOCUMENT_MULTIPAGE_IMAGE: "multipageError", FILE_UNREADABLE: "unreadableError",
  BUSINESS_ACCESS_DENIED: "accessError", INSUFFICIENT_CAPABILITY: "accessError", INACTIVE_BUSINESS: "inactiveError", BUSINESS_NOT_FOUND: "businessError", IDENTITY_REQUIRED: "identityError",
  BUSINESS_DAILY_LIMIT: "dailyLimitError", UPLOAD_FAILED: "storageError", DOCUMENT_STORAGE_FAILURE: "storageError",
} as const satisfies Record<string, keyof (typeof messages)["en"]["documents"]>;
/** The same file would be refused again: only another one helps. */
export const NEEDS_ANOTHER_FILE: ReadonlySet<string> = new Set(["EMPTY_DOCUMENT", "DOCUMENT_TOO_LARGE", "UPLOAD_REQUEST_TOO_LARGE", "UNSUPPORTED_DOCUMENT_FORMAT", "DOCUMENT_MIME_EXTENSION_MISMATCH", "DOCUMENT_SIGNATURE_MISMATCH", "DOCUMENT_PASSWORD_PROTECTED", "DOCUMENT_TOO_MANY_PAGES", "DOCUMENT_MULTIPAGE_IMAGE", "FILE_UNREADABLE"]);
