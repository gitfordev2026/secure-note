// Cloudflare environment utilities
// Provides access to Cloudflare bindings (D1, KV, etc.) from the AsyncLocalStorage context
// set by OpenNext's runWithCloudflareRequestContext

interface DbEnv {
  DB: unknown;
  SESSION_SECRET: string;
  RATE_LIMIT?: unknown;
  [key: string]: unknown;
}

// Get Cloudflare env from AsyncLocalStorage context (set by OpenNext's runWithCloudflareRequestContext)
export function getCloudflareEnv(): DbEnv | undefined {
  if (typeof globalThis === "undefined") return undefined;

  // OpenNext stores Cloudflare context at this symbol
  const contextSymbol = Symbol.for("__cloudflare-context__");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const context = (globalThis as any)[contextSymbol] as { env?: DbEnv } | undefined;
  return context?.env;
}

// Get the D1 database binding
export function getDBBinding(): unknown {
  // 1. Try Cloudflare Worker context (set by runWithCloudflareRequestContext)
  const cfEnv = getCloudflareEnv();
  if (cfEnv?.DB) return cfEnv.DB;

  // 2. Try process.env (for local development with wrangler pages dev)
  const processEnv = (process.env as Record<string, unknown>).DB;
  if (processEnv) return processEnv;

  return undefined;
}

// Get RATE_LIMIT KV binding
export function getRateLimitBinding(): unknown {
  const cfEnv = getCloudflareEnv();
  if (cfEnv?.RATE_LIMIT) return cfEnv.RATE_LIMIT;

  // Fallback to globalThis (set by Cloudflare Workers)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const globalRateLimit = (globalThis as any).RATE_LIMIT;
  if (globalRateLimit) return globalRateLimit;

  return undefined;
}

// Get SESSION_SECRET
export function getSessionSecret(): string {
  // 1. Check process.env first (populated by OpenNext at runtime start)
  const processSecret = process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;

  if (processSecret) {
    return processSecret;
  }

  // 2. Fall back to Cloudflare env from ALS context
  const cfEnv = getCloudflareEnv();
  if (cfEnv?.SESSION_SECRET) {
    return cfEnv.SESSION_SECRET;
  }

  // 3. Build-time fallback - not used at runtime
  const isBuildTime = process.env.NEXT_PHASE === "phase-production-build" ||
    process.env.NEXT_PHASE === "phase-development-server" ||
    process.env.NEXT_PHASE === "phase-production-server";

  if (isBuildTime) return "build-time-secret-do-not-use-in-production";

  // 4. Last resort: generate a secret (only for development/testing)
  // In production, this MUST come from environment variables
  const generatedSecret = "dev-generated-secret-" + Date.now().toString(36).repeat(3);
  console.error("[getSessionSecret] WARNING: Using generated secret! Set SESSION_SECRET in wrangler-worker.toml vars for production.");
  return generatedSecret;
}

// Create a DB connection using Cloudflare bindings
export function createDbFromCloudflareEnv(): ReturnType<typeof import("@/db/connection").createDb> | null {
  const DB = getDBBinding();
  if (!DB) {
    const isBuildTime = process.env.NEXT_PHASE === "phase-production-build" ||
      process.env.NEXT_PHASE === "phase-development-server" ||
      process.env.NEXT_PHASE === "phase-production-server";

    if (isBuildTime) {
      return null;
    }
    throw new Error(
      "D1 database binding (env.DB) is not available. " +
      "To develop locally, run: npx wrangler pages dev . --port 3080 " +
      "(This injects Cloudflare bindings including D1. " +
      "Do NOT use 'next dev' directly as it doesn't provide D1 bindings.)"
    );
  }

  // Dynamic import to avoid circular dependency
  const { createDb } = require("@/db/connection");
  return createDb({ DB, SESSION_SECRET: getSessionSecret() });
}