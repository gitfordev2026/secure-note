/**
 * Rate limiting utility for Cloudflare Pages/Workers
 * Uses Cloudflare KV for distributed, persistent rate limiting across isolates
 */

export interface RateLimitConfig {
  /** Maximum requests allowed in the window */
  maxRequests: number;
  /** Time window in milliseconds */
  windowMs: number;
  /** Block duration after exceeding limit (optional) */
  blockDurationMs?: number;
  /** Custom key prefix */
  keyPrefix?: string;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetTime: number;
  blocked?: boolean;
  retryAfter?: number;
}

/**
 * Cloudflare KV namespace binding type
 * Available as process.env.RATE_LIMIT in Workers environment
 */
interface KVNamespace {
  get(key: string, options?: { type: "text" }): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number }): Promise<{ keys: Array<{ name: string }> }>;
}

/**
 * Get the KV namespace binding
 * In production: process.env.RATE_LIMIT (wrangler binding)
 * In development: returns a mock for local testing
 */
function getKVNamespace(): KVNamespace | null {
  // In Cloudflare Workers, the binding is available on globalThis
  // @ts-ignore - Cloudflare Workers global
  const kv = globalThis.RATE_LIMIT;
  if (kv && typeof kv.get === "function" && typeof kv.put === "function") {
    return kv as KVNamespace;
  }

  // Fallback for Node.js environment (local dev with wrangler dev)
  // @ts-ignore - Node.js process.env
  if (typeof process !== "undefined" && process.env.RATE_LIMIT) {
    return process.env.RATE_LIMIT as unknown as KVNamespace;
  }

  return null;
}

/**
 * In-memory fallback for local development without KV binding
 * Only used when KV namespace is not available
 */
const memoryStore = new Map<string, {
  count: number;
  resetTime: number;
  blocked?: boolean;
  blockExpires?: number;
}>();

// Cleanup interval for memory fallback
if (typeof setInterval !== "undefined") {
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of memoryStore.entries()) {
      if (entry.resetTime < now && (!entry.blockExpires || entry.blockExpires < now)) {
        memoryStore.delete(key);
      }
    }
  }, 5 * 60 * 1000);
}

/**
 * Internal rate limit entry stored in KV
 */
interface KVRateLimitEntry {
  count: number;
  resetTime: number;
  blocked?: boolean;
  blockExpires?: number;
}

/**
 * Check and increment rate limit for a key using Cloudflare KV
 * Falls back to in-memory store if KV is not available (local dev)
 */
export async function checkRateLimit(
  identifier: string,
  config: RateLimitConfig
): Promise<RateLimitResult> {
  const key = `${config.keyPrefix || "rl"}:${identifier}`;
  const now = Date.now();
  const kv = getKVNamespace();

  if (kv) {
    // --- Cloudflare KV Implementation ---
    const stored = await kv.get(key, { type: "text" });
    let entry: KVRateLimitEntry | null = stored ? JSON.parse(stored) : null;

    // Check if currently blocked
    if (entry?.blocked && entry.blockExpires && entry.blockExpires > now) {
      return {
        allowed: false,
        remaining: 0,
        resetTime: entry.blockExpires,
        blocked: true,
        retryAfter: Math.ceil((entry.blockExpires - now) / 1000),
      };
    }

    // Reset window if expired
    if (!entry || entry.resetTime < now) {
      const resetTime = now + config.windowMs;
      const newEntry: KVRateLimitEntry = {
        count: 1,
        resetTime,
      };
      // TTL = windowMs + buffer (in seconds)
      const ttl = Math.ceil((config.windowMs + 60_000) / 1000);
      await kv.put(key, JSON.stringify(newEntry), { expirationTtl: ttl });

      return {
        allowed: true,
        remaining: config.maxRequests - 1,
        resetTime,
      };
    }

    // Increment counter
    entry.count++;
    const remaining = Math.max(0, config.maxRequests - entry.count);

    // Check if exceeded
    if (entry.count > config.maxRequests) {
      const blockDuration = config.blockDurationMs || config.windowMs;
      const blockExpires = now + blockDuration;

      entry.blocked = true;
      entry.blockExpires = blockExpires;

      // TTL = blockDuration + buffer
      const ttl = Math.ceil((blockDuration + 60_000) / 1000);
      await kv.put(key, JSON.stringify(entry), { expirationTtl: ttl });

      return {
        allowed: false,
        remaining: 0,
        resetTime: blockExpires,
        blocked: true,
        retryAfter: Math.ceil(blockDuration / 1000),
      };
    }

    // Update entry with same TTL
    const ttl = Math.ceil((entry.resetTime - now + 60_000) / 1000);
    await kv.put(key, JSON.stringify(entry), { expirationTtl: Math.max(ttl, 60) });

    return {
      allowed: true,
      remaining,
      resetTime: entry.resetTime,
    };
  } else {
    // --- In-Memory Fallback (Local Dev Only) ---
    const entry = memoryStore.get(key);

    // Check if currently blocked
    if (entry?.blocked && entry.blockExpires && entry.blockExpires > now) {
      return {
        allowed: false,
        remaining: 0,
        resetTime: entry.blockExpires,
        blocked: true,
        retryAfter: Math.ceil((entry.blockExpires - now) / 1000),
      };
    }

    // Reset window if expired
    if (!entry || entry.resetTime < now) {
      const resetTime = now + config.windowMs;
      memoryStore.set(key, {
        count: 1,
        resetTime,
      });
      return {
        allowed: true,
        remaining: config.maxRequests - 1,
        resetTime,
      };
    }

    // Increment counter
    entry.count++;
    const remaining = Math.max(0, config.maxRequests - entry.count);

    // Check if exceeded
    if (entry.count > config.maxRequests) {
      const blockDuration = config.blockDurationMs || config.windowMs;
      const blockExpires = now + blockDuration;

      entry.blocked = true;
      entry.blockExpires = blockExpires;
      memoryStore.set(key, entry);

      return {
        allowed: false,
        remaining: 0,
        resetTime: blockExpires,
        blocked: true,
        retryAfter: Math.ceil(blockDuration / 1000),
      };
    }

    memoryStore.set(key, entry);

    return {
      allowed: true,
      remaining,
      resetTime: entry.resetTime,
    };
  }
}

/**
 * Get client identifier from request (IP + optional path)
 * Uses Cloudflare headers for accurate IP detection
 */
export function getClientIdentifier(request: Request, path?: string): string {
  // Cloudflare sets these headers
  const cfConnectingIp = request.headers.get("cf-connecting-ip");
  const realIp = request.headers.get("x-real-ip");
  const forwardedFor = request.headers.get("x-forwarded-for");

  const ip = cfConnectingIp || realIp || forwardedFor?.split(",")[0]?.trim() || "unknown";

  return path ? `${ip}:${path}` : ip;
}

/**
 * Pre-configured rate limiters for common endpoints
 */
export const rateLimiters = {
  // Strict: 5 requests per minute for login/signup, 15 min block on exceed
  auth: {
    maxRequests: 5,
    windowMs: 60 * 1000,
    blockDurationMs: 15 * 60 * 1000,
    keyPrefix: "auth",
  },
  // Password reset: 3 requests per hour
  passwordReset: {
    maxRequests: 3,
    windowMs: 60 * 60 * 1000,
    blockDurationMs: 60 * 60 * 1000,
    keyPrefix: "pwdreset",
  },
  // Moderate: 30 requests per minute for general API
  api: {
    maxRequests: 30,
    windowMs: 60 * 1000,
    keyPrefix: "api",
  },
  // Lenient: 100 requests per minute for static assets
  static: {
    maxRequests: 100,
    windowMs: 60 * 1000,
    keyPrefix: "static",
  },
} as const;

/**
 * Apply rate limit and return error response if blocked
 */
export async function applyRateLimit(
  identifier: string,
  config: RateLimitConfig
): Promise<{ success: boolean; response?: Response }> {
  const result = await checkRateLimit(identifier, config);

  if (!result.allowed) {
    const response = new Response(
      JSON.stringify({
        error: "Too many requests. Please try again later.",
        retryAfter: result.retryAfter
      }),
      {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": String(result.retryAfter || Math.ceil(config.windowMs / 1000)),
          "X-RateLimit-Limit": String(config.maxRequests),
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": String(Math.ceil(result.resetTime / 1000)),
        },
      }
    );
    return { success: false, response };
  }

  return { success: true };
}

/**
 * Rate limit headers for successful responses
 */
export function getRateLimitHeaders(result: RateLimitResult, config: RateLimitConfig): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(config.maxRequests),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.resetTime / 1000)),
  };
}