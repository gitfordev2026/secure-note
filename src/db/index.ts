import { createDb } from "@/db/connection";
import { getDBBinding, getSessionSecret } from "@/lib/cloudflare-env";

export {
  users,
  notes,
  sessions,
  noteTags,
  accounts,
  authSessions,
  verificationTokens,
  passwordResetTokens,
  auditLogs,
} from "@/db/schema";
export {
  createDb,
  eq,
  and,
  desc,
  asc,
  sql,
  ilike,
  or,
  count,
  inArray,
} from "@/db/connection";

export function db() {
  return createDb({ DB: getDBBinding(), SESSION_SECRET: getSessionSecret() });
}
