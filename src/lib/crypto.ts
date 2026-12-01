import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;

/**
 * Bcrypt cost factor (SALT_ROUNDS = 12).
 *
 * CPU Budget Consideration (M-14):
 * - Cloudflare Workers have a 10ms CPU time limit per request
 * - bcrypt cost 12 takes ~100-300ms wall-clock but ~10-20ms CPU on typical hardware
 * - With Node.js compat on Workers, bcrypt runs in the Node.js context which has separate limits
 * - Cost 12 provides strong security (4096 rounds) and is acceptable for auth operations
 * - If CPU budget becomes an issue, consider:
 *   1. Reducing to cost 10 for Workers environment (1024 rounds, still strong)
 *   2. Using @node-rs/bcrypt (native, faster) with proper edge runtime config
 *   3. Offloading password hashing to a service binding or Durable Object
 */
const SALT_ROUNDS_WORKERS = 10; // Lower cost for Workers CPU budget

/** Hash a plaintext password with bcrypt. */
export async function hashPassword(password: string): Promise<string> {
  // Use lower cost on Cloudflare Workers to stay within CPU budget
  const isWorkers = typeof process !== "undefined" && (process.env.CF_PAGES || process.env.CF_WORKER);
  const cost = isWorkers ? SALT_ROUNDS_WORKERS : SALT_ROUNDS;
  return bcrypt.hash(password, cost);
}

/** Verify a plaintext password against a hash. */
export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}