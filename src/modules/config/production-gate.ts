const PRODUCTION_CONFIGURATION_MESSAGE = "Production configuration is invalid.";
const PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const SERVICE_ACCOUNT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/;
const PRIVATE_KEY_PATTERN = /-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+-----END (?:RSA )?PRIVATE KEY-----/;
const APP_ID_PATTERN = /^1:\d+:web:[a-z0-9]+$/;
const PROCESSOR_ID_PATTERN = /^[a-zA-Z0-9-]{3,128}$/;
const BUCKET_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9.-]{0,61}[a-z0-9])?$/;
// A bucket created in the EU jurisdiction is reached at <account-id>.eu.r2.cloudflarestorage.com.
const R2_HOST_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.eu)?\.r2\.cloudflarestorage\.com$/;

const requiredProductionModes = {
  AUTH_MODE: "firebase",
  PERSISTENCE_MODE: "postgres",
  STORAGE_MODE: "r2",
  RATE_LIMIT_MODE: "postgres",
} as const;

const requiredProductionValues = [
  "DATABASE_URL",
  "FIREBASE_PROJECT_ID",
  "FIREBASE_CLIENT_EMAIL",
  "FIREBASE_PRIVATE_KEY",
  "NEXT_PUBLIC_FIREBASE_API_KEY",
  "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
  "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  "NEXT_PUBLIC_FIREBASE_APP_ID",
  "R2_ENDPOINT",
  "R2_BUCKET_NAME",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "RATE_LIMIT_KEY_SECRET",
] as const;

export type ProductionConfiguration = {
  readonly authMode: "firebase";
  readonly ocrProvider: "google-document-ai" | "local-tesseract" | "worker";
  readonly persistenceMode: "postgres";
  readonly storageMode: "r2";
  readonly rateLimitMode: "postgres";
};

export class ProductionConfigurationError extends Error {
  readonly name = "ProductionConfigurationError";

  constructor() {
    super(PRODUCTION_CONFIGURATION_MESSAGE);
  }
}

function isPlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized.includes("replace-with") ||
    normalized.includes("replace_with") ||
    normalized.includes("changeme") ||
    normalized.includes("change-me") ||
    normalized.includes("placeholder") ||
    /(?:^|[-_.:/])(?:synthetic|dummy|sample|fake|example|test)(?:$|[-_.:/])/i.test(normalized) ||
    normalized.includes("<account-id>") ||
    normalized.includes("<your-") ||
    normalized.includes("your-secret");
}

function requiredValue(environment: NodeJS.ProcessEnv, name: string): string | null {
  const value = environment[name];
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized && !isPlaceholder(normalized) ? normalized : null;
}

function isValidProjectId(value: string | null): value is string {
  return value !== null && PROJECT_ID_PATTERN.test(value);
}

function isValidHttpsUrl(value: string | null, hostnameSuffix?: string): boolean {
  if (!value || isPlaceholder(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) &&
      (!hostnameSuffix || url.hostname.endsWith(hostnameSuffix));
  } catch {
    return false;
  }
}

function hasInvalidEndpointSyntax(value: string, url: URL): boolean {
  const authorityMatch = /^https:\/\/([^/?#]*)(.*)$/i.exec(value);
  if (!authorityMatch) return true;

  const authorityHost = authorityMatch[1].slice(authorityMatch[1].lastIndexOf("@") + 1);
  const suffix = authorityMatch[2];

  return authorityHost.includes(":") ||
    (suffix !== "" && suffix !== "/") ||
    Boolean(url.search) ||
    Boolean(url.hash) ||
    Boolean(url.username) ||
    Boolean(url.password);
}

function isValidHttpsEndpoint(value: string | null, hostnamePattern: RegExp): boolean {
  if (!isValidHttpsUrl(value)) return false;
  try {
    const url = new URL(value!);
    return hostnamePattern.test(url.hostname) &&
      url.pathname === "/" &&
      !url.port &&
      !hasInvalidEndpointSyntax(value!, url);
  } catch {
    return false;
  }
}

function isValidDatabaseUrl(value: string | null): boolean {
  if (!value || isPlaceholder(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "postgres:" || url.protocol === "postgresql:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function isValidR2Endpoint(value: string | null): boolean {
  return isValidHttpsEndpoint(value, R2_HOST_PATTERN);
}

function isValidPrivateKey(value: string | null): boolean {
  return value !== null && PRIVATE_KEY_PATTERN.test(value.replaceAll("\\n", "\n"));
}

function isValidRateLimitSecret(value: string | null): boolean {
  return value !== null && value.length >= 32;
}

function isValidServiceAccount(value: string | null, projectId: string): boolean {
  if (!value) return false;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    const credentials = parsed as Record<string, unknown>;
    return credentials.type === "service_account" &&
      credentials.project_id === projectId &&
      typeof credentials.client_email === "string" &&
      SERVICE_ACCOUNT_EMAIL_PATTERN.test(credentials.client_email) &&
      typeof credentials.private_key === "string" &&
      isValidPrivateKey(credentials.private_key);
  } catch {
    return false;
  }
}

function hasRequiredValues(environment: NodeJS.ProcessEnv): boolean {
  return requiredProductionValues.every((name) => requiredValue(environment, name) !== null);
}

function hasGoogleConfiguration(environment: NodeJS.ProcessEnv, firebaseProjectId: string): boolean {
  const googleProjectId = requiredValue(environment, "GOOGLE_CLOUD_PROJECT_ID");
  const googleLocation = requiredValue(environment, "GOOGLE_CLOUD_LOCATION");
  const processorId = requiredValue(environment, "GOOGLE_DOCUMENT_AI_PROCESSOR_ID");
  const serviceAccount = requiredValue(environment, "GOOGLE_SERVICE_ACCOUNT_JSON");
  return googleProjectId === firebaseProjectId && ["us", "eu"].includes(googleLocation ?? "") &&
    processorId !== null && PROCESSOR_ID_PATTERN.test(processorId) &&
    isValidServiceAccount(serviceAccount, googleProjectId);
}

const WORKER_TOKEN_SHA256_PATTERN = /^[0-9a-f]{64}$/;
const WORKER_HOST_PATTERN = /^[a-z0-9.-]+(:\d{2,5})?$/;

/**
 * LH-082: the local reader's token, kept only as its SHA-256 (lowercase hex), and the tailnet host its requests must come to
 * (lowercase, with its port when it is not the default). The one check of these two values: the production gate and the
 * reader's routes (worker/auth.ts) both use it. Null when either is missing or malformed. The token
 * can be changed without stopping the reader: the new one's hash goes in WORKER_TOKEN_SHA256_NEXT, the reader changes, and
 * the hash moves to its place. A variable of its own, so that a version of the app that does not know it still starts.
 */
export function workerConfiguration(environment: Readonly<Record<string, string | undefined>> = process.env): { hashes: string[]; host: string } | null {
  const next = environment.WORKER_TOKEN_SHA256_NEXT;
  const hashes = [environment.WORKER_TOKEN_SHA256 ?? "", ...(next ? [next] : [])];
  const host = environment.WORKER_HOST ?? "";
  return hashes.every((hash) => WORKER_TOKEN_SHA256_PATTERN.test(hash)) && WORKER_HOST_PATTERN.test(host) ? { hashes, host } : null;
}

/** True when the reader's token hash and host are both set and well formed. */
export function workerConfigured(environment: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return workerConfiguration(environment) !== null;
}

/** LH-081: the statement AI is Claude Opus 5.5 on Vertex AI in the EU (D8), with its own project and service account. */
function hasVertexConfiguration(environment: NodeJS.ProcessEnv): boolean {
  const projectId = requiredValue(environment, "VERTEX_PROJECT_ID");
  return isValidProjectId(projectId) && isValidServiceAccount(requiredValue(environment, "VERTEX_SERVICE_ACCOUNT_JSON"), projectId);
}

export function parseProductionConfiguration(
  environment: NodeJS.ProcessEnv = process.env,
): ProductionConfiguration | null {
  if (environment.NODE_ENV !== "production") return null;
  if (!hasRequiredValues(environment)) return null;
  if (!Object.entries(requiredProductionModes).every(([name, expected]) => environment[name] === expected)) return null;

  const firebaseProjectId = requiredValue(environment, "FIREBASE_PROJECT_ID");
  const firebaseClientEmail = requiredValue(environment, "FIREBASE_CLIENT_EMAIL");
  const firebasePrivateKey = requiredValue(environment, "FIREBASE_PRIVATE_KEY");
  const publicApiKey = requiredValue(environment, "NEXT_PUBLIC_FIREBASE_API_KEY");
  const publicAuthDomain = requiredValue(environment, "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN");
  const publicProjectId = requiredValue(environment, "NEXT_PUBLIC_FIREBASE_PROJECT_ID");
  const publicAppId = requiredValue(environment, "NEXT_PUBLIC_FIREBASE_APP_ID");
  if (
    !isValidProjectId(firebaseProjectId) ||
    !isValidProjectId(publicProjectId) ||
    firebaseProjectId !== publicProjectId ||
    !firebaseClientEmail ||
    !SERVICE_ACCOUNT_EMAIL_PATTERN.test(firebaseClientEmail) ||
    !isValidPrivateKey(firebasePrivateKey) ||
    !publicApiKey ||
    publicAuthDomain !== `${firebaseProjectId}.firebaseapp.com` ||
    !publicAppId ||
    !APP_ID_PATTERN.test(publicAppId) ||
    !isValidDatabaseUrl(requiredValue(environment, "DATABASE_URL")) ||
    !isValidR2Endpoint(requiredValue(environment, "R2_ENDPOINT")) ||
    !BUCKET_NAME_PATTERN.test(requiredValue(environment, "R2_BUCKET_NAME") ?? "") ||
    !requiredValue(environment, "R2_ACCESS_KEY_ID") ||
    !requiredValue(environment, "R2_SECRET_ACCESS_KEY") ||
    !isValidRateLimitSecret(requiredValue(environment, "RATE_LIMIT_KEY_SECRET"))
  ) return null;

  const ocrProvider = environment.OCR_PROVIDER;
  // LH-082: "worker" reads invoices on the local reader, with Tesseract when it is away; only with the reader's settings.
  if (ocrProvider !== "local-tesseract" &&
      (ocrProvider !== "google-document-ai" || !hasGoogleConfiguration(environment, firebaseProjectId)) &&
      (ocrProvider !== "worker" || !workerConfigured(environment))) return null;
  // Unset keeps the statement AI off and the app works without it; set, it must be the complete EU Vertex reader.
  // Read raw: requiredValue would treat "fake" or "test" as a placeholder, and so as unset.
  const statementReader = environment.STATEMENT_READER?.trim() ?? "";
  if (statementReader !== "" &&
      (statementReader !== "vertex" || !hasVertexConfiguration(environment)) &&
      (statementReader !== "worker" || !workerConfigured(environment))) return null;

  return {
    authMode: "firebase",
    ocrProvider,
    persistenceMode: "postgres",
    storageMode: "r2",
    rateLimitMode: "postgres",
  };
}

export function assertProductionConfiguration(environment: NodeJS.ProcessEnv = process.env): void {
  if (environment.NODE_ENV !== "production") return;
  if (!parseProductionConfiguration(environment)) throw new ProductionConfigurationError();
}
