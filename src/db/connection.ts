import { drizzle } from "drizzle-orm/d1";
import { eq, and, desc, asc, sql, ilike, or, count, inArray } from "drizzle-orm";

import type { Env } from "@/types";

// Create a Drizzle instance bound to a D1 database
export function createDb(env: Env) {
  if (!env.DB) {
    throw new Error(
      "D1 database binding (env.DB) is not available. " +
      "To develop locally, run: npx wrangler pages dev . --port 3080 " +
      "(This injects Cloudflare bindings including D1. " +
      "Do NOT use 'next dev' directly as it doesn't provide D1 bindings.)"
    );
  }
  return drizzle(env.DB as unknown as D1Database);
}

/**
 * Check if D1 database is available and responsive.
 * Returns true if healthy, false if unavailable.
 */
export async function checkDbHealth(db: ReturnType<typeof createDb>): Promise<boolean> {
  try {
    // Simple query to verify D1 connectivity
    await db.select({ test: sql`1` }).from(sql`sqlite_master`).limit(1);
    return true;
  } catch {
    return false;
  }
}

/**
 * Graceful degradation modes for D1 unavailability
 */
export enum DbAvailabilityMode {
  FULL = "full",           // Full read/write access
  READ_ONLY = "read_only", // Reads work, writes queued/blocked
  UNAVAILABLE = "unavailable", // D1 completely down
}

/**
 * Detect current database availability mode
 */
export async function detectDbMode(db: ReturnType<typeof createDb>): Promise<DbAvailabilityMode> {
  const isHealthy = await checkDbHealth(db);
  if (!isHealthy) {
    return DbAvailabilityMode.UNAVAILABLE;
  }
  // Could add more checks here (e.g., write test, latency threshold)
  return DbAvailabilityMode.FULL;
}

/**
 * Wrapper for database operations with graceful degradation
 */
export async function withDbGraceful<T>(
  db: ReturnType<typeof createDb>,
  operation: (db: ReturnType<typeof createDb>) => Promise<T>,
  options?: {
    readOnlyFallback?: () => Promise<T>;
    unavailableFallback?: () => Promise<T>;
  }
): Promise<T> {
  const mode = await detectDbMode(db);

  switch (mode) {
    case DbAvailabilityMode.FULL:
      return operation(db);
    case DbAvailabilityMode.READ_ONLY:
      if (options?.readOnlyFallback) {
        return options.readOnlyFallback();
      }
      throw new Error("Database in read-only mode; write operations not allowed");
    case DbAvailabilityMode.UNAVAILABLE:
      if (options?.unavailableFallback) {
        return options.unavailableFallback();
      }
      throw new Error("Database temporarily unavailable. Please try again later.");
  }
}

// Re-export commonly used query builders for convenience
export { eq, and, desc, asc, sql, ilike, or, count, inArray };

export type DB = ReturnType<typeof createDb>;

// Type for D1Database to avoid importing from @cloudflare/workers-types
interface D1Database {
  prepare(query: string): D1PreparedStatement;
  dump(): Promise<ArrayBuffer>;
  batch<T>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T>(colName?: string): Promise<T | null>;
  run(): Promise<D1Result<unknown>>;
  all<T>(): Promise<D1Result<T>>;
}

interface D1Result<T> {
  results: T[];
  success: boolean;
  meta: { duration: number; changes: number; last_row_id: number };
}