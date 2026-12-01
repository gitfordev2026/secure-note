import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import type { Adapter } from "next-auth/adapters";
import type { NextAuthConfig } from "next-auth";
import { eq } from "drizzle-orm";
import { createDb } from "@/db/connection";
import { users, accounts, authSessions, verificationTokens } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { checkRateLimit, getClientIdentifier, rateLimiters } from "@/lib/rate-limit";
import { loginSchema } from "@/validations";

interface AuthUser {
  id: string;
  name: string | null;
  email: string | null;
  role: "user" | "admin";
  status: "active" | "disabled";
  rememberMe: boolean;
}

// Detect build-time to avoid database initialization
const isBuildTime = process.env.NEXT_PHASE === "phase-production-build" ||
  process.env.NEXT_PHASE === "phase-development-server" ||
  process.env.NEXT_PHASE === "phase-production-server";

interface DbEnv {
  DB: unknown;
  SESSION_SECRET: string;
  RATE_LIMIT?: unknown;
}

// Get Cloudflare env from AsyncLocalStorage context (set by OpenNext's runWithCloudflareRequestContext)
function getCloudflareEnv(): DbEnv | undefined {
  if (typeof globalThis === "undefined") return undefined;

  // OpenNext stores Cloudflare context at this symbol
  const contextSymbol = Symbol.for("__cloudflare-context__");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const context = (globalThis as any)[contextSymbol] as { env?: DbEnv } | undefined;
  const result = context?.env;
  console.error("### [getCloudflareEnv] context:", !!context, "env:", !!result, "DB:", !!result?.DB, "SESSION_SECRET:", !!result?.SESSION_SECRET, "RATE_LIMIT:", !!result?.RATE_LIMIT, "keys:", result ? Object.keys(result) : "none");
  return result;
}

// Get the DB binding - tries Cloudflare context first, then process.env
function getDBBinding(): unknown {
  // 1. Try Cloudflare Worker context (set by runWithCloudflareRequestContext)
  const cfEnv = getCloudflareEnv();
  if (cfEnv?.DB) return cfEnv.DB;

  // 2. Try process.env (for local development with wrangler pages dev)
  const processEnv = (process.env as Record<string, unknown>).DB;
  if (processEnv) return processEnv;

  return undefined;
}

// Get RATE_LIMIT KV binding
function getRateLimitBinding(): unknown {
  const cfEnv = getCloudflareEnv();
  if (cfEnv?.RATE_LIMIT) return cfEnv.RATE_LIMIT;

  // Fallback to globalThis (set by Cloudflare Workers)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const globalRateLimit = (globalThis as any).RATE_LIMIT;
  if (globalRateLimit) return globalRateLimit;

  return undefined;
}

// Get SESSION_SECRET - use process.env (populated by OpenNext's populateProcessEnv from Cloudflare env)
// This matches the approach used in auth-edge.ts which works correctly
function getSessionSecret(): string {
  const processSecret = process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  console.error("[getSessionSecret] process.env.SESSION_SECRET:", !!process.env.SESSION_SECRET, "len:", process.env.SESSION_SECRET?.length);
  console.error("[getSessionSecret] process.env.NEXTAUTH_SECRET:", !!process.env.NEXTAUTH_SECRET);
  console.error("[getSessionSecret] process.env.AUTH_SECRET:", !!process.env.AUTH_SECRET);
  console.error("[getSessionSecret] processSecret:", !!processSecret, "len:", processSecret?.length);

  if (processSecret) {
    const secretPrefix = processSecret.slice(0, 8);
    const charCodes = Array.from(processSecret.slice(0, 16)).map(c => c.charCodeAt(0)).join(',');
    let hash = 0;
    for (let i = 0; i < processSecret.length; i++) {
      hash = ((hash << 5) - hash) + processSecret.charCodeAt(i);
      hash |= 0;
    }
    let hash2 = 0;
    for (let i = 0; i < processSecret.length; i++) {
      hash2 = (hash2 * 31 + processSecret.charCodeAt(i)) | 0;
    }
    console.error("[getSessionSecret] Using secret from process.env, length=" + processSecret.length + " prefix=" + secretPrefix + " charCodes=" + charCodes + " hash1=" + hash.toString(16) + " hash2=" + hash2.toString(16));
    return processSecret;
  }

  // Build-time fallback - not used at runtime
  if (isBuildTime) return "build-time-secret-do-not-use-in-production";

  // Last resort: generate a secret (only for development/testing)
  // In production, this MUST come from environment variables
  const generatedSecret = "dev-generated-secret-" + Date.now().toString(36).repeat(3);
  console.error("[getSessionSecret] WARNING: Using generated secret! Set SESSION_SECRET in wrangler-worker.toml vars for production.");
  return generatedSecret;
}

// Lazy database getter - only creates DB when actually needed at runtime
function getDb(): ReturnType<typeof createDb> | null {
  const DB = getDBBinding();
  if (!DB) {
    if (isBuildTime) {
      // During build, return null - the actual adapter will be created at runtime when needed
      return null;
    }
    throw new Error(
      "D1 database binding (env.DB) is not available. " +
      "To develop locally, run: npx wrangler pages dev . --port 3080 " +
      "(This injects Cloudflare bindings including D1. " +
      "Do NOT use 'next dev' directly as it doesn't provide D1 bindings.)"
    );
  }
  return createDb({ DB, SESSION_SECRET: getSessionSecret() });
}

// Create adapter at runtime, not build time
let cachedAdapter: ReturnType<typeof DrizzleAdapter> | undefined;
function getAdapter(): ReturnType<typeof DrizzleAdapter> | undefined {
  if (cachedAdapter) return cachedAdapter;
  const db = getDb();
  if (!db) {
    // During build, return undefined - this won't be used since no auth operations happen at build time
    return undefined;
  }
  cachedAdapter = DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: authSessions,
    verificationTokensTable: verificationTokens,
  });
  return cachedAdapter;
}

declare module "next-auth" {
  interface User {
    role?: "user" | "admin";
    status?: "active" | "disabled";
    rememberMe?: boolean;
  }
  interface Session {
    user: {
      id: string;
      name: string | null;
      email: string | null;
      role: "user" | "admin";
      status: "active" | "disabled";
    };
  }
  interface JWT {
    id: string;
    role: "user" | "admin";
    status: "active" | "disabled";
    rememberMe?: boolean;
  }
}

console.error("### [auth-config] MODULE LOADED, isBuildTime:", isBuildTime, "process.env.SESSION_SECRET:", !!process.env.SESSION_SECRET, "process.env.NEXTAUTH_SECRET:", !!process.env.NEXTAUTH_SECRET, "process.env.AUTH_SECRET:", !!process.env.AUTH_SECRET);

// Synchronous config function for NextAuth v5 lazy initialization
// This function is called per-request, so Cloudflare context is available
function createAuthConfig(req: Request | undefined): NextAuthConfig {
  console.error("### [createAuthConfig] FUNCTION CALLED, req:", req ? "present" : "undefined", req?.url, "req type:", typeof req, "req constructor:", req?.constructor?.name);
  console.error("### [createAuthConfig] process.env.SESSION_SECRET:", !!process.env.SESSION_SECRET, "length:", process.env.SESSION_SECRET?.length);
  console.error("### [createAuthConfig] process.env.NEXTAUTH_SECRET:", !!process.env.NEXTAUTH_SECRET);
  console.error("### [createAuthConfig] process.env.AUTH_SECRET:", !!process.env.AUTH_SECRET);
  console.error("### [createAuthConfig] isBuildTime:", isBuildTime);

  // Get rate limit KV binding and make it available globally for rate-limit.ts
  const rateLimitKV = getRateLimitBinding();
  if (rateLimitKV && typeof globalThis !== "undefined") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).RATE_LIMIT = rateLimitKV;
  }

  let adapter: ReturnType<typeof DrizzleAdapter> | undefined;
  try {
    adapter = getAdapter();
    console.error("[createAuthConfig] Adapter created:", !!adapter);
  } catch (error) {
    console.error("[createAuthConfig] Adapter creation failed:", error);
    // Return minimal config without adapter for providers endpoint
    adapter = undefined;
  }

  // Get secret using the robust getSessionSecret function
  const secret = getSessionSecret();
  console.error("[createAuthConfig] Secret configured, length:", secret.length, "trustHost: true");
  console.error("[createAuthConfig] Secret prefix:", secret.slice(0, 8), "charCodes:", Array.from(secret.slice(0, 16)).map(c => c.charCodeAt(0)).join(','));
  console.error("[createAuthConfig] Secret source: Cloudflare env =", !!getCloudflareEnv()?.SESSION_SECRET, "process.env =", !!process.env.SESSION_SECRET);

  return {
    secret,
    trustHost: true,
    adapter,
    providers: [
      Credentials({
        name: "credentials",
        credentials: {
          email: { label: "Email", type: "email" },
          password: { label: "Password", type: "password" },
          rememberMe: { label: "Remember me", type: "checkbox" },
        },
        authorize: async (credentials, request) => {
          if (!credentials?.email || !credentials?.password) {
            return null;
          }

          const parsed = loginSchema.safeParse({
            email: credentials.email,
            password: credentials.password,
            rememberMe: credentials.rememberMe === "true",
          });

          if (!parsed.success) {
            return null;
          }

          const { email, password, rememberMe } = parsed.data;
          const db = getDb();

          if (!db) {
            throw new Error("Database not available");
          }

          // Rate limiting - use client IP from request headers
          // request is passed by NextAuth v5 as second parameter to authorize
          const identifier = getClientIdentifier(request || new Request("http://localhost"), "/api/auth/signin");
          const rateLimitResult = await checkRateLimit(identifier, rateLimiters.auth);
          if (!rateLimitResult.allowed) {
            throw new Error(`RATE_LIMITED:${rateLimitResult.retryAfter}`);
          }

          const [user] = await db
            .select()
            .from(users)
            .where(eq(users.email, email))
            .limit(1);

          if (!user || !user.password) {
            return null;
          }

          // Check account lockout
          if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
            const retryAfter = Math.ceil(
              (new Date(user.lockedUntil).getTime() - Date.now()) / 1000
            );
            throw new Error(`LOCKED:${retryAfter}`);
          }

          if (user.status === "disabled") {
            throw new Error("DISABLED");
          }

          const valid = await verifyPassword(password, user.password);

          if (!valid) {
            // Increment failed login attempts
            const newAttempts = (user.failedLoginAttempts || 0) + 1;
            const updates: Record<string, unknown> = {
              failedLoginAttempts: newAttempts,
              updatedAt: new Date(),
            };

            const MAX_FAILED_ATTEMPTS = 5;
            const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
            if (newAttempts >= MAX_FAILED_ATTEMPTS) {
              updates.lockedUntil = new Date(Date.now() + LOCKOUT_DURATION_MS);
            }

            await db
              .update(users)
              .set(updates)
              .where(eq(users.id, user.id));

            if (newAttempts >= MAX_FAILED_ATTEMPTS) {
              throw new Error(`LOCKED:${Math.ceil(LOCKOUT_DURATION_MS / 1000)}`);
            }

            throw new Error("INVALID_CREDENTIALS");
          }

          // Reset failed login attempts on successful login
          await db
            .update(users)
            .set({
              failedLoginAttempts: 0,
              lockedUntil: null,
              lastLoginAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(users.id, user.id));

          return {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            status: user.status,
            rememberMe: rememberMe ?? false,
          } satisfies AuthUser;
        },
      }),
    ],
    session: {
      strategy: "jwt" as const,
      maxAge: 7 * 24 * 60 * 60, // 7 days default
    },
    callbacks: {
      async session({ session, token }: { session: any; token: any }) {
        if (session.user) {
          session.user.id = token.id;
          session.user.role = token.role ?? "user";
          session.user.status = token.status ?? "active";
        }
        return session;
      },
      async jwt({ token, user }: { token: any; user?: any }) {
        if (user) {
          token.id = user.id;
          token.role = user.role ?? "user";
          token.status = user.status ?? "active";
          token.rememberMe = user.rememberMe ?? false;
        }
        return token;
      },
    },
    pages: {
      signIn: "/auth/login",
      error: "/auth/login",
    },
    events: {
      async signIn({ user, isNewUser }) {
        // Could add logging here
        void user;
        void isNewUser;
      },
    },
    debug: process.env.NODE_ENV === "development",
  };
}

export const { handlers, signIn, signOut, auth } = NextAuth(createAuthConfig);