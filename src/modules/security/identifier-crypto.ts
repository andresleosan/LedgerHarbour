import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
/** Used only when no key is configured outside production and outside PostgreSQL mode (tests, local memory runs). */
const TEST_KEY = Buffer.from("ledgerharbour-test-key-0123456789", "utf8").subarray(0, 32);

function key(): Buffer {
  const configured = process.env.LH_IDENTIFIER_KEY?.trim();
  if (!configured) {
    if (process.env.NODE_ENV === "production" || process.env.PERSISTENCE_MODE === "postgres") {
      throw new Error("LH_IDENTIFIER_KEY is required to store identifiers.");
    }
    return TEST_KEY;
  }
  const bytes = /^[0-9a-f]{64}$/i.test(configured) ? Buffer.from(configured, "hex") : Buffer.from(configured, "base64");
  if (bytes.length !== 32) throw new Error("LH_IDENTIFIER_KEY must be 32 bytes, as 64 hex characters or base64.");
  return bytes;
}

/** TIN, Social Security number, GST number and similar: AES-256-GCM with a fresh random nonce each time. */
export function encryptIdentifier(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(":");
}

export function decryptIdentifier(stored: string): string {
  const [version, iv, tag, body, ...rest] = stored.split(":");
  if (version !== VERSION || !iv || !tag || body === undefined || rest.length) throw new Error("Unreadable identifier.");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}

/** All but the last three characters replaced: "JY123456C" becomes "******56C". */
export function maskIdentifier(plain: string): string {
  const visible = plain.length > 3 ? plain.slice(-3) : "";
  return "*".repeat(plain.length - visible.length) + visible;
}
