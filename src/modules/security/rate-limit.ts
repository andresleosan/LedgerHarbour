import { createPostgresRateLimiter } from "./postgres-rate-limit";

export interface RateLimitResult {
  readonly success: boolean;
  readonly remaining: number;
  readonly resetAt: number;
}

export interface RateLimiter {
  limit(key: string): Promise<RateLimitResult>;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

type RateLimitDefinition = {
  keyPrefix: string;
  maxRequests: number;
  windowMs: number;
};

export interface InMemoryRateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
}

export class InMemoryRateLimiter implements RateLimiter {
  private readonly entries = new Map<string, RateLimitEntry>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(options: InMemoryRateLimiterOptions) {
    if (!Number.isInteger(options.maxRequests) || options.maxRequests < 1) throw new Error("maxRequests must be a positive integer");
    if (!Number.isFinite(options.windowMs) || options.windowMs < 1) throw new Error("windowMs must be positive");
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
    this.now = options.now ?? Date.now;
  }

  async limit(key: string): Promise<RateLimitResult> {
    const now = this.now();
    const existing = this.entries.get(key);
    const entry = !existing || existing.resetAt <= now
      ? { count: 0, resetAt: now + this.windowMs }
      : existing;
    entry.count += 1;
    this.entries.set(key, entry);
    return {
      success: entry.count <= this.maxRequests,
      remaining: Math.max(0, this.maxRequests - entry.count),
      resetAt: entry.resetAt,
    };
  }
}

const sharedRateLimiters = new Map<string, RateLimiter>();

function createConfiguredRateLimiter(definition: RateLimitDefinition): RateLimiter {
  const mode = process.env.RATE_LIMIT_MODE ?? (process.env.NODE_ENV === "production" ? "" : "memory");
  if (process.env.NODE_ENV === "production" && mode !== "postgres") {
    throw new Error("PostgreSQL rate limiting is required in production");
  }
  if (mode === "memory") {
    const key = `memory:${definition.keyPrefix}`;
    const existing = sharedRateLimiters.get(key);
    if (existing) return existing;
    // The browser harness runs `next dev`, which compiles NODE_ENV as "development". Production never reaches
    // this branch: memory mode is refused above.
    const maxRequests = process.env.NODE_ENV !== "production" && process.env.LEDGERHARBOUR_PLAYWRIGHT_HARNESS === "true"
      ? Math.max(definition.maxRequests, 100)
      : definition.maxRequests;
    const limiter = new InMemoryRateLimiter({ maxRequests, windowMs: definition.windowMs });
    sharedRateLimiters.set(key, limiter);
    return limiter;
  }
  if (mode !== "postgres") throw new Error("Unsupported rate limit mode");
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("PostgreSQL rate limiting requires DATABASE_URL");
  const keySecret = process.env.RATE_LIMIT_KEY_SECRET?.trim();
  if (!keySecret) throw new Error("PostgreSQL rate limiting requires RATE_LIMIT_KEY_SECRET");

  const key = `postgres:${definition.keyPrefix}`;
  const existing = sharedRateLimiters.get(key);
  if (existing) return existing;
  const limiter = createPostgresRateLimiter(databaseUrl, {
    maxRequests: definition.maxRequests,
    windowMs: definition.windowMs,
    keySecret,
  });
  sharedRateLimiters.set(key, limiter);
  return limiter;
}

const AUTH_RATE_LIMIT: RateLimitDefinition = {
  keyPrefix: "auth",
  maxRequests: 10,
  windowMs: 5 * 60 * 1000,
};

// LH-082: a month's papers go up in one batch, one request each. What a business may store in a day has its own limit below.
const AUTHENTICATED_RATE_LIMITS = {
  upload: {
    keyPrefix: "authenticated-upload",
    maxRequests: 120,
    windowMs: 5 * 60 * 1000,
  },
  // Asked before a batch: a few requests however many papers it has.
  "documents-check": {
    keyPrefix: "authenticated-documents-check",
    maxRequests: 60,
    windowMs: 5 * 60 * 1000,
  },
  // Putting a paper in the local reader's queue, which costs the server nothing.
  "ocr-process": {
    keyPrefix: "authenticated-ocr-process",
    maxRequests: 60,
    windowMs: 5 * 60 * 1000,
  },
  // Reading a paper inside the request (Tesseract), which keeps a processor of the server busy.
  "ocr-in-request": {
    keyPrefix: "authenticated-ocr-in-request",
    maxRequests: 10,
    windowMs: 5 * 60 * 1000,
  },
  // The whole business in one ZIP, every paper included: the server holds all of it in memory while it is made.
  "whole-archive": {
    keyPrefix: "authenticated-whole-archive",
    maxRequests: 6,
    windowMs: 5 * 60 * 1000,
  },
  // Looking for a business to join. Any registered person may, so nobody goes through the whole list by trying names.
  "business-search": {
    keyPrefix: "authenticated-business-search",
    maxRequests: 30,
    windowMs: 5 * 60 * 1000,
  },
  // Asking for a new business, or to join one: each request waits for a person to answer it.
  "business-request": {
    keyPrefix: "authenticated-business-request",
    maxRequests: 20,
    windowMs: 5 * 60 * 1000,
  },
  "project-request": {
    keyPrefix: "authenticated-project-request",
    maxRequests: 10,
    windowMs: 5 * 60 * 1000,
  },
  "project-membership": {
    keyPrefix: "authenticated-project-membership",
    maxRequests: 20,
    windowMs: 5 * 60 * 1000,
  },
  "platform-administration": {
    keyPrefix: "authenticated-platform-administration",
    maxRequests: 30,
    windowMs: 5 * 60 * 1000,
  },
} satisfies Record<string, RateLimitDefinition>;

export type AuthenticatedRateLimitScope = keyof typeof AUTHENTICATED_RATE_LIMITS;

const AGGREGATED_RATE_LIMITS = {
  upload: {
    keyPrefix: "authenticated-upload-address",
    maxRequests: 240,
    windowMs: 5 * 60 * 1000,
  },
  "documents-check": {
    keyPrefix: "authenticated-documents-check-address",
    maxRequests: 120,
    windowMs: 5 * 60 * 1000,
  },
  "ocr-process": {
    keyPrefix: "authenticated-ocr-process-address",
    maxRequests: 120,
    windowMs: 5 * 60 * 1000,
  },
  "ocr-in-request": {
    keyPrefix: "authenticated-ocr-in-request-address",
    maxRequests: 20,
    windowMs: 5 * 60 * 1000,
  },
  "whole-archive": {
    keyPrefix: "authenticated-whole-archive-address",
    maxRequests: 12,
    windowMs: 5 * 60 * 1000,
  },
  "business-search": {
    keyPrefix: "authenticated-business-search-address",
    maxRequests: 60,
    windowMs: 5 * 60 * 1000,
  },
  "business-request": {
    keyPrefix: "authenticated-business-request-address",
    maxRequests: 40,
    windowMs: 5 * 60 * 1000,
  },
  "project-request": {
    keyPrefix: "authenticated-project-request-address",
    maxRequests: 20,
    windowMs: 5 * 60 * 1000,
  },
  "project-membership": {
    keyPrefix: "authenticated-project-membership-address",
    maxRequests: 40,
    windowMs: 5 * 60 * 1000,
  },
  "platform-administration": {
    keyPrefix: "authenticated-platform-administration-address",
    maxRequests: 60,
    windowMs: 5 * 60 * 1000,
  },
} satisfies Record<AuthenticatedRateLimitScope, RateLimitDefinition>;

// LH-081: at most 200 AI questions per business in 24 hours. In production it is kept in PostgreSQL, so a deploy does not reset it.
const REVIEW_AI_RATE_LIMIT: RateLimitDefinition = {
  keyPrefix: "business-review-ai",
  maxRequests: 200,
  windowMs: 24 * 60 * 60 * 1000,
};

export function createReviewAiRateLimiter(): RateLimiter {
  return createConfiguredRateLimiter(REVIEW_AI_RATE_LIMIT);
}

// LH-082 (AUT-4): at most 300 automatic line proposals per business in 24 hours (100 per import, see auto-classify.ts).
// Its own count: the reader classifying imported lines never uses up the person's 200 questions.
const AUTO_CLASSIFY_RATE_LIMIT: RateLimitDefinition = {
  keyPrefix: "business-auto-classify",
  maxRequests: 300,
  windowMs: 24 * 60 * 60 * 1000,
};

export function createAutoClassifyRateLimiter(): RateLimiter {
  return createConfiguredRateLimiter(AUTO_CLASSIFY_RATE_LIMIT);
}

// LH-082: a category asked for each invoice that waits, at most as many as papers may be stored in a day. Its own count, so a
// big batch of invoices never uses up the bank lines'.
const INVOICE_CATEGORY_RATE_LIMIT: RateLimitDefinition = {
  keyPrefix: "business-invoice-category",
  maxRequests: 400,
  windowMs: 24 * 60 * 60 * 1000,
};

export function createInvoiceCategoryRateLimiter(): RateLimiter {
  return createConfiguredRateLimiter(INVOICE_CATEGORY_RATE_LIMIT);
}

// LH-080: at most 10 statement reads per business in 24 hours, every attempt counted. Kept in PostgreSQL in production.
const STATEMENT_READING_RATE_LIMIT: RateLimitDefinition = {
  keyPrefix: "business-statement-reading",
  maxRequests: 10,
  windowMs: 24 * 60 * 60 * 1000,
};

// LH-082: the local reader costs nothing per read, so a business may bring the statements of several years in a day.
const LOCAL_STATEMENT_READING_RATE_LIMIT: RateLimitDefinition = {
  keyPrefix: "business-statement-reading-local",
  maxRequests: 60,
  windowMs: 24 * 60 * 60 * 1000,
};

/** `local`: read by the local reader and not by a paid service. */
export function createStatementReadingRateLimiter(local = false): RateLimiter {
  return createConfiguredRateLimiter(local ? LOCAL_STATEMENT_READING_RATE_LIMIT : STATEMENT_READING_RATE_LIMIT);
}

// LH-082: at most 400 papers stored per business in 24 hours, so one account cannot fill the store or the reader's queue.
const BUSINESS_DAILY_UPLOAD_LIMIT: RateLimitDefinition = {
  keyPrefix: "business-daily-upload",
  maxRequests: 400,
  windowMs: 24 * 60 * 60 * 1000,
};

export function createBusinessUploadRateLimiter(): RateLimiter {
  return createConfiguredRateLimiter(BUSINESS_DAILY_UPLOAD_LIMIT);
}

export function createAuthRateLimiter(): RateLimiter {
  return createConfiguredRateLimiter(AUTH_RATE_LIMIT);
}

export function createAuthenticatedRateLimiter(scope: AuthenticatedRateLimitScope): RateLimiter {
  return createConfiguredRateLimiter(AUTHENTICATED_RATE_LIMITS[scope]);
}

export function createAggregatedRateLimiter(scope: AuthenticatedRateLimitScope): RateLimiter {
  return createConfiguredRateLimiter(AGGREGATED_RATE_LIMITS[scope]);
}

export function resetRateLimitersForTests(): void {
  if (process.env.NODE_ENV === "test") sharedRateLimiters.clear();
}
