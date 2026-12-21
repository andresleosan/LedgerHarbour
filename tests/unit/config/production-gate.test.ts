import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  assertProductionConfiguration,
  workerConfigured,
  ProductionConfigurationError,
} from "../../../src/modules/config/production-gate";
import { createPlaywrightServerEnv } from "../../../scripts/playwright-server";

function validProductionEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "production",
    AUTH_MODE: "firebase",
    OCR_PROVIDER: "google-document-ai",
    PERSISTENCE_MODE: "postgres",
    STORAGE_MODE: "r2",
    RATE_LIMIT_MODE: "postgres",
    DATABASE_URL: "postgresql://runtime.ledgerharbour.invalid/ledgerharbour",
    FIREBASE_PROJECT_ID: "ledgerharbour-prod",
    FIREBASE_CLIENT_EMAIL: "firebase-adminsdk@ledgerharbour-prod.iam.gserviceaccount.com",
    FIREBASE_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nunit-key-material\n-----END PRIVATE KEY-----\n",
    NEXT_PUBLIC_FIREBASE_API_KEY: "web-api-key-7f3a8c2d",
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "ledgerharbour-prod.firebaseapp.com",
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: "ledgerharbour-prod",
    NEXT_PUBLIC_FIREBASE_APP_ID: "1:1234567890:web:abcdef123456",
    R2_ENDPOINT: "https://account-id.r2.cloudflarestorage.com",
    R2_BUCKET_NAME: "ledgerharbour-prod",
    R2_ACCESS_KEY_ID: "r2-access-7f3a8c2d",
    R2_SECRET_ACCESS_KEY: "r2-secret-7f3a8c2d",
    RATE_LIMIT_KEY_SECRET: "rate-limit-key-secret-12345678901234567890",
    GOOGLE_CLOUD_PROJECT_ID: "ledgerharbour-prod",
    GOOGLE_CLOUD_LOCATION: "us",
    GOOGLE_DOCUMENT_AI_PROCESSOR_ID: "processor-id",
    GOOGLE_SERVICE_ACCOUNT_JSON: '{"type":"service_account","project_id":"ledgerharbour-prod","client_email":"ocr@ledgerharbour-prod.iam.gserviceaccount.com","private_key":"-----BEGIN PRIVATE KEY-----\\nunit-key-material\\n-----END PRIVATE KEY-----\\n"}',
  };
}

describe("production configuration gate", () => {
  it("accepts the complete production contract", () => {
    expect(() => assertProductionConfiguration(validProductionEnvironment())).not.toThrow();
  });

  it("allows local OCR in production without Document AI credentials and retains the other gates", () => {
    const environment = validProductionEnvironment();
    environment.OCR_PROVIDER = "local-tesseract";
    for (const variable of Object.keys(environment).filter((name) => name.startsWith("GOOGLE_"))) {
      delete environment[variable];
    }

    expect(() => assertProductionConfiguration(environment)).not.toThrow();

    environment.RATE_LIMIT_MODE = "memory";
    expect(() => assertProductionConfiguration(environment)).toThrow(ProductionConfigurationError);
  });

  it("keeps the statement AI off unless the EU Vertex reader is fully configured (LH-081)", () => {
    const environment = validProductionEnvironment();
    expect(() => assertProductionConfiguration(environment)).not.toThrow();

    for (const reader of ["fake", "test", "openai"]) {
      environment.STATEMENT_READER = reader;
      expect(() => assertProductionConfiguration(environment)).toThrow(ProductionConfigurationError);
    }

    environment.STATEMENT_READER = "vertex";
    expect(() => assertProductionConfiguration(environment)).toThrow(ProductionConfigurationError);

    environment.VERTEX_PROJECT_ID = "ledgerharbour-ia";
    environment.VERTEX_SERVICE_ACCOUNT_JSON = '{"type":"service_account","project_id":"ledgerharbour-ia","client_email":"lector@ledgerharbour-ia.iam.gserviceaccount.com","private_key":"-----BEGIN PRIVATE KEY-----\\nunit-key-material\\n-----END PRIVATE KEY-----\\n"}';
    expect(() => assertProductionConfiguration(environment)).not.toThrow();

    environment.VERTEX_PROJECT_ID = "otro-proyecto";
    expect(() => assertProductionConfiguration(environment)).toThrow(ProductionConfigurationError);
  });

  describe("the local reader (LH-082)", () => {
    // An invented hash and host; the real ones never enter the repository.
    const withWorker = (setting: "STATEMENT_READER" | "OCR_PROVIDER") => {
      const environment = validProductionEnvironment();
      environment[setting] = "worker";
      environment.WORKER_TOKEN_SHA256 = "a".repeat(64);
      environment.WORKER_HOST = "reader.example.ts.net:443";
      return environment;
    };

    it("worker is accepted with its token hash and host", () => {
      expect(() => assertProductionConfiguration(withWorker("STATEMENT_READER"))).not.toThrow();
      expect(() => assertProductionConfiguration(withWorker("OCR_PROVIDER"))).not.toThrow();
      expect(workerConfigured({ NODE_ENV: "production", WORKER_TOKEN_SHA256: "0123456789abcdef".repeat(4), WORKER_HOST: "reader.example.ts.net" })).toBe(true);
    });

    it("worker is refused without them", () => {
      for (const setting of ["STATEMENT_READER", "OCR_PROVIDER"] as const) {
        for (const missing of ["WORKER_TOKEN_SHA256", "WORKER_HOST"]) {
          const environment = withWorker(setting);
          delete environment[missing];
          expect(() => assertProductionConfiguration(environment)).toThrow(ProductionConfigurationError);
        }
      }
    });

    it("worker is refused with a malformed hash", () => {
      for (const hash of ["A".repeat(64), "a".repeat(63), "g".repeat(64), `${"a".repeat(64)}\n`]) {
        for (const setting of ["STATEMENT_READER", "OCR_PROVIDER"] as const) {
          const environment = withWorker(setting);
          environment.WORKER_TOKEN_SHA256 = hash;
          expect(() => assertProductionConfiguration(environment)).toThrow(ProductionConfigurationError);
        }
      }
      expect(workerConfigured({ NODE_ENV: "production", WORKER_TOKEN_SHA256: "a".repeat(64), WORKER_HOST: "https://reader.example.ts.net" })).toBe(false);
    });
  });

  it("fails closed with a generic error when a required value is missing", () => {
    const environment = validProductionEnvironment();
    delete environment.FIREBASE_PRIVATE_KEY;

    expect(() => assertProductionConfiguration(environment)).toThrow(ProductionConfigurationError);
    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
    expect(() => assertProductionConfiguration(environment)).not.toThrowError(/FIREBASE_PRIVATE_KEY|test-key/);
  });

  it.each([
    ["DATABASE_URL", "postgresql://replace-with-database-url/ledgerharbour"],
    ["R2_ENDPOINT", "https://<account-id>.r2.cloudflarestorage.com"],
    ["RATE_LIMIT_KEY_SECRET", "replace-with-rate-limit-key-secret"],
    ["R2_ACCESS_KEY_ID", "replace-with-r2-access-key"],
    ["GOOGLE_DOCUMENT_AI_PROCESSOR_ID", "replace-with-invoice-parser-id"],
  ])("rejects placeholders in %s", (name, value) => {
    const environment = validProductionEnvironment();
    environment[name] = value;

    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
    expect(() => assertProductionConfiguration(environment)).not.toThrowError(new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });

  it("rejects malformed Google service account JSON without exposing it", () => {
    const environment = validProductionEnvironment();
    const malformed = "google-service-account-secret";
    environment.GOOGLE_SERVICE_ACCOUNT_JSON = malformed;

    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
    expect(() => assertProductionConfiguration(environment)).not.toThrowError(new RegExp(malformed));
  });

  it("rejects incomplete Google service account credentials", () => {
    const environment = validProductionEnvironment();
    environment.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ type: "service_account", project_id: "ledgerharbour-prod" });

    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
  });

  it("rejects inconsistent Firebase and Google project configuration", () => {
    const environment = validProductionEnvironment();
    environment.NEXT_PUBLIC_FIREBASE_PROJECT_ID = "other-project";

    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
  });

  it.each([
    ["FIREBASE_PROJECT_ID", "example-project"],
    ["NEXT_PUBLIC_FIREBASE_API_KEY", "test-public-api-key"],
    ["R2_ACCESS_KEY_ID", "synthetic-r2-key"],
    ["RATE_LIMIT_KEY_SECRET", "fake-rate-limit-secret"],
  ])("rejects obvious synthetic values in %s", (name, value) => {
    const environment = validProductionEnvironment();
    environment[name] = value;

    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
  });

  it("requires the exact Cloudflare R2 endpoint host", () => {
    const environment = validProductionEnvironment();
    environment.R2_ENDPOINT = "https://account-id.r2.example.com";

    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
  });

  it("accepts the endpoint of an R2 bucket in the EU jurisdiction and no other segment", () => {
    const environment = validProductionEnvironment();
    environment.R2_ENDPOINT = "https://account-id.eu.r2.cloudflarestorage.com";
    expect(() => assertProductionConfiguration(environment)).not.toThrow();

    environment.R2_ENDPOINT = "https://account-id.us.r2.cloudflarestorage.com";
    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
  });

  it.each([
    ["R2_ENDPOINT", "https://account-id.r2.cloudflarestorage.com/path"],
    ["R2_ENDPOINT", "https://account-id.r2.cloudflarestorage.com?token=value"],
    ["R2_ENDPOINT", "https://account-id.r2.cloudflarestorage.com#fragment"],
    ["R2_ENDPOINT", "https://user:pass@account-id.r2.cloudflarestorage.com"],
    ["R2_ENDPOINT", "https://account-id.r2.cloudflarestorage.com:443"],
    ["NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", "ledgerharbour-prod.firebaseapp.com/path"],
    ["NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", "ledgerharbour-prod.firebaseapp.com?query=value"],
    ["NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", "user@ledgerharbour-prod.firebaseapp.com"],
    ["NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", "ledgerharbour-prod.firebaseapp.com:443"],
    ["GOOGLE_CLOUD_LOCATION", "us/path"],
    ["GOOGLE_CLOUD_LOCATION", "https://documentai.googleapis.com"],
    ["GOOGLE_CLOUD_LOCATION", "us?query=value"],
  ])("rejects unsafe endpoint syntax in %s", (name, value) => {
    const environment = validProductionEnvironment();
    environment[name] = value;

    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
  });

  it.each([
    ["DATABASE_URL", "not-a-database-url"],
    ["R2_ENDPOINT", "http://account-id.r2.cloudflarestorage.com"],
  ])("rejects invalid URL in %s", (name, value) => {
    const environment = validProductionEnvironment();
    environment[name] = value;

    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
  });

  it.each([
    ["AUTH_MODE", "development"],
    ["OCR_PROVIDER", "fake"],
    ["PERSISTENCE_MODE", "memory"],
    ["STORAGE_MODE", "local"],
    ["RATE_LIMIT_MODE", "memory"],
  ])("rejects %s=%s in production", (name, value) => {
    const environment = validProductionEnvironment();
    environment[name] = value;

    expect(() => assertProductionConfiguration(environment)).toThrow("Production configuration is invalid.");
  });

  it("keeps the browser harness on explicit non-paid test providers", () => {
    const source = readFileSync(new URL("../../../playwright.config.ts", import.meta.url), "utf8");
    const serverSource = readFileSync(new URL("../../../scripts/playwright-server.ts", import.meta.url), "utf8");

    expect(serverSource).toContain('AUTH_MODE: "firebase"');
    expect(serverSource).toContain('OCR_PROVIDER: "fake"');
    expect(serverSource).toContain('PERSISTENCE_MODE: "memory"');
    expect(serverSource).toContain('STORAGE_MODE: "local"');
    expect(serverSource).toContain('RATE_LIMIT_MODE: "memory"');
    expect(serverSource).toContain('LEDGERHARBOUR_PLAYWRIGHT_HARNESS: "true"');
    expect(serverSource).not.toContain("...process.env");
    expect(source).not.toContain("GOOGLE_SERVICE_ACCOUNT_JSON");
    expect(source).toContain("scripts/playwright-server.ts");
    expect(source).not.toContain("env: createPlaywright");
  });

  it("passes only the test whitelist to the web server", () => {
    const effective = createPlaywrightServerEnv({
      NODE_ENV: "test",
      PATH: "test-path",
      DATABASE_URL: "postgresql://secret.example/database",
      GOOGLE_SERVICE_ACCOUNT_JSON: "secret-json",
      R2_SECRET_ACCESS_KEY: "secret-r2",
      RATE_LIMIT_KEY_SECRET: "secret-rate-limit-key",
      FIREBASE_PRIVATE_KEY: "secret-firebase",
    });

    expect(effective).toMatchObject({ PATH: "test-path", NODE_ENV: "test", AUTH_MODE: "firebase", OCR_PROVIDER: "fake", STATEMENT_READER: "fake" });
    expect(effective).not.toHaveProperty("DATABASE_URL");
    expect(effective).not.toHaveProperty("GOOGLE_SERVICE_ACCOUNT_JSON");
    expect(effective).not.toHaveProperty("R2_SECRET_ACCESS_KEY");
    expect(effective).not.toHaveProperty("RATE_LIMIT_KEY_SECRET");
    expect(effective).not.toHaveProperty("FIREBASE_PRIVATE_KEY");
    expect(effective).not.toHaveProperty("WORKER_TOKEN_SHA256");
  });

  it("opens the reader's queue to the web server only for the reader's folder, with the hash of the run's token", () => {
    const token = "made-up-token-for-this-test-only-0000000000";
    const reader = createPlaywrightServerEnv({ NODE_ENV: "test", PATH: "test-path", LH_E2E_READER: "worker", LH_E2E_WORKER_TOKEN: token });
    expect(reader).toMatchObject({ STATEMENT_READER: "worker", OCR_PROVIDER: "worker", INVOICE_READ_TIMEOUT_SECONDS: "45", WORKER_HOST: "127.0.0.1:3100", READER_HYBRID_ALLOWED: "true" });
    expect(reader.WORKER_TOKEN_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(reader)).not.toContain(token);
    expect(createPlaywrightServerEnv({ NODE_ENV: "test", PATH: "test-path", LH_E2E_READER: "worker" })).toMatchObject({ STATEMENT_READER: "fake", OCR_PROVIDER: "fake" });
    expect(createPlaywrightServerEnv({ NODE_ENV: "test", PATH: "test-path", LH_E2E_WORKER_TOKEN: token })).not.toHaveProperty("WORKER_HOST");
  });

  it.skipIf(!existsSync(new URL("../../../.github/workflows/ci.yml", import.meta.url)))
  ("keeps CI on explicit test providers without development auth or secrets when a workflow exists", () => {
    const source = readFileSync(new URL("../../../.github/workflows/ci.yml", import.meta.url), "utf8");

    expect(source).toContain("AUTH_MODE: firebase");
    expect(source).toContain("OCR_PROVIDER: fake");
    expect(source).toContain("PERSISTENCE_MODE: memory");
    expect(source).toContain("STORAGE_MODE: local");
    expect(source).toContain("RATE_LIMIT_MODE: memory");
    expect(source).not.toContain("AUTH_MODE: development");
    expect(source).not.toContain("DEV_SESSION_SECRET");
    expect(source).not.toContain("DATABASE_URL:");
    expect(source).not.toContain("GOOGLE_SERVICE_ACCOUNT_JSON:");
    expect(source).not.toContain("FIREBASE_PRIVATE_KEY:");
    expect(source).not.toContain("R2_SECRET_ACCESS_KEY:");
    expect(source).not.toContain("RATE_LIMIT_KEY_SECRET:");
  });

  it("keeps Vitest on Firebase test auth instead of development sessions", () => {
    const source = readFileSync(new URL("../../../tests/setup.ts", import.meta.url), "utf8");

    expect(source).toContain('AUTH_MODE ??= "firebase"');
    expect(source).not.toContain("DEV_SESSION_SECRET");
    expect(source).not.toContain('AUTH_MODE ??= "development"');
  });
});
