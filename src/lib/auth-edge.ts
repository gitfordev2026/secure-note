import NextAuth from "next-auth";

/**
 * Edge-compatible NextAuth configuration for middleware.
 * Only provides the `auth` function for session reading.
 * Does not include database adapter, providers, or Node.js-specific APIs.
 */
export const { auth } = NextAuth({
  // Secret for decoding session tokens - populated by OpenNext's populateProcessEnv
  secret: process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET,
  // Trust host for Cloudflare Workers deployment
  trustHost: true,
  // Empty providers array - not needed for session reading only
  providers: [],
  // No adapter needed for session reading only
  // Session strategy: database (sessions stored in database, but we only read the token)
  session: {
    strategy: "jwt" as const,
  },
  // Disable debug in production
  debug: process.env.NODE_ENV === "development",
});

// Re-export types for consistency
export type { Session } from "next-auth";