# secure-note - Technical Specification

## Problem Statement

Individuals and small teams need a simple, private note-taking application that works offline-first, syncs across devices, and doesn't require a complex backend infrastructure. Existing solutions (Notion, Obsidian Sync, Evernote) are either too heavy, require paid plans for basic sync, or lock data in proprietary formats. 

This project builds a minimal, self-hostable note-taking app on Cloudflare's free tier that:
- Costs $0/month for up to 10k users on Cloudflare's generous free tier
- Keeps user data portable (SQLite/D1, standard formats)
- Requires zero infrastructure management (Workers + D1 + Pages)
- Can be deployed by a single developer in under 10 minutes

**Success criteria**: A single developer can deploy this to their own Cloudflare account, create an account, write notes with rich text, and have them persist across devices — all within 15 minutes of cloning the repo.

---

## Goals & Non-Goals

### Goals (In Scope for MVP)
- User authentication: email/password signup, login, logout, session management
- Note management: create, read, update, delete notes with title, rich text content, category, tags
- Note organization: pin, archive, filter by category, search by title/content
- Admin panel: user listing, role changes, account disable/enable, user deletion with cascade
- Audit logging: all admin actions logged with actor, action, target, timestamp
- Deployment: one-command deploy to Cloudflare Pages via Wrangler
- Security: bcrypt(12), HttpOnly/Secure/SameSite=Strict cookies, CSP headers, rate limiting on auth

### Non-Goals (Explicitly Out of Scope for MVP)
- **Email verification** — no email provider integration, no verification flow
- **Password reset** — no "forgot password" flow, no token delivery
- **File attachments/images** — notes are text-only; Tiptap image support requires R2/S3
- **Real-time collaboration** — no WebSockets, no operational transform, no presence
- **Offline sync / PWA** — no service worker, no IndexedDB, no conflict resolution
- **SSO / SAML / OIDC** — no enterprise auth, no Auth.js providers beyond credentials
- **Multi-region / read replicas** — D1 is single-region; accept latency for non-US users
- **Mobile apps** — responsive web only; no React Native, no Capacitor
- **Teams / organizations / multi-tenancy** — single-tenant by design; users table has no tenant_id
- **Advanced search** — basic ILIKE on title/content only; no FTS5, no Vectorize, no Meilisearch
- **Rich text export** — no Markdown/PDF/HTML export; content stored as Tiptap JSON
- **Admin UI for audit logs** — audit logs written to DB; viewing via direct DB query or future iteration
- **Two-factor authentication** — no TOTP, no WebAuthn, no backup codes

---

## Proposed Architecture

### High-Level Component Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                        Cloudflare Edge                            │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │   Pages     │  │  Workers    │  │     D1      │              │
│  │  (Static)   │  │  (API/SSR)  │  │  (SQLite)   │              │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘              │
│         │                │                │                      │
│         │                │                │                      │
│  ┌──────▼────────────────▼────────────────▼──────┐              │
│  │           OpenNext Adapter                    │              │
│  │  (Next.js 16 → Workers + R2 Incremental Cache)│              │
│  └────────────────────────────────────────────────┘              │
└─────────────────────────────────────────────────────────────────┘
```

### Data Flows

#### Login Flow
1. User submits credentials → `POST /api/auth/login` (API route)
2. Server validates bcrypt hash against D1 `users` table
3. On success: generate 32-byte cryptographically random session token
4. Hash token with SHA-256, store in D1 `sessions` table with 7d/30d expiry
5. Set `secure-note_session` cookie: HttpOnly, Secure, SameSite=Strict, Path=/
6. Return redirect to `/dashboard` (user) or `/admin` (admin)
7. Rotate CSRF token, set in separate cookie

#### Note Save Flow
1. User edits note in Tiptap editor → `POST /api/notes` (API route)
2. Middleware validates session cookie → `requireUser()` resolves user ID
3. Zod validates payload (title required, content sanitized, tags array)
4. Drizzle inserts into D1 `notes` table with `userId` FK
5. Return created note with sanitized content
6. Client updates local cache, shows success toast

#### Admin User Delete Flow
1. Admin clicks delete → `DELETE /api/admin/users/[id]` (API route)
2. Middleware validates session + `requireAdmin()` 
3. CSRF double-submit cookie validated
4. Server checks: not self-deletion, not last admin
5. Drizzle deletes user → cascades to `notes`, `sessions` via FK
6. Audit log entry written: `{ adminId, action: "user.delete", targetType: "user", targetId, details: { email, role } }`
7. Return success

### Edge Runtime Constraints
- **CPU budget**: 10ms per request (Workers limit)
  - bcrypt cost 12 ≈ 3-5ms on Workers
  - SHA-256 ≈ 0.1ms
  - D1 round-trip ≈ 2-4ms (same region)
  - **Total auth path**: ~6-9ms — within budget but tight
  - **Mitigation**: Consider bcrypt cost 10 for login (configurable), offload to service binding if needed
- **Memory**: 128MB per isolate
- **Bundle**: < 1MB worker script (OpenNext + app code)
- **D1**: 10GB limit, single-region, no read replicas

### Middleware / Auth Boundaries
- `middleware.ts` runs on all routes except `/api/auth/*` and static assets
- Validates `secure-note_session` cookie against D1 `sessions` table
- Sets `x-user-id`, `x-user-role` headers for downstream
- Blocks access to `/dashboard`, `/notes/*`, `/settings`, `/admin/*` without valid session
- Redirects authenticated users away from `/login`, `/signup`

### D1 Connection Lifecycle
- `createDb({ DB, SESSION_SECRET })` creates Drizzle instance per request
- D1 binding injected via Wrangler `[[d1_databases]]` → `process.env.DB`
- No connection pooling (Workers are stateless); each request gets fresh transaction
- Transactions used for multi-table writes (e.g., user delete + audit log)

### Tiptap → JSON → Hydration Flow
1. Client: Tiptap editor outputs JSON (ProseMirror schema)
2. `POST /api/notes` stores JSON string in `notes.content` (TEXT)
3. `GET /api/notes` returns JSON string
4. Client: `useEditor` hydrates from JSON → Tiptap renders
5. **Sanitization**: DOMPurify on client before render; server stores raw JSON (trust but verify)
6. **Content format**: Tiptap JSON (not HTML, not Markdown) — enables full fidelity round-trip

---

## Alternatives Considered

| Decision | Chosen | Rejected Alternatives | Rationale |
|----------|--------|----------------------|-----------|
| **Authentication** | Custom (bcrypt + sessions + middleware) | **Auth.js/NextAuth v5** (Credentials + D1 adapter), Clerk, Supabase Auth, Lucia | Auth.js D1 adapter not production-ready; Clerk/Supabase add vendor dependency and cost; Lucia abandoned. Custom auth keeps zero dependencies, full control, but owns all security burden. **Risk accepted** — see Risks & Mitigations. |
| **Database** | Cloudflare D1 (SQLite) | Turso (libSQL), Neon (Postgres), PlanetScale (MySQL), Supabase (Postgres) | D1 is free, integrated with Workers/Pages, zero config. Turso adds cost at scale. Postgres options need separate connection pooling (PgBouncer) and cost >$0 on free tiers. |
| **ORM** | Drizzle ORM | Prisma, Kysely, raw SQL | Drizzle: lightweight, edge-compatible, TypeScript-first, no codegen step. Prisma: heavy, requires query engine binary (not edge-friendly). Kysely: great but more verbose. |
| **Rich Text Editor** | Tiptap (ProseMirror) | Lexical, Slate, Quill, plain `<textarea>` + Markdown | Tiptap: mature, headless, JSON output, collaborative-ready (future). Lexical: newer, less ecosystem. Markdown: loses fidelity, no nested blocks. |
| **Deployment** | Cloudflare Pages + Workers | Vercel, Netlify, Railway, Fly.io, self-hosted VPS | Pages + Workers: $0 free tier, D1 native, global edge, git-based deploys. Vercel: generous but D1 not native. VPS: ops burden. |
| **State Management** | Server Actions + API Routes (dual — see B-03) | tRPC, React Query + API routes, SWR, plain fetch | Next.js 16 Server Actions are first-class; API routes needed for webhooks/CORS. Dual path is a known gap (B-03) — will consolidate to Server Actions. |
| **Rate Limiting** | In-memory Map (current) → **Cloudflare KV (planned)** | Upstash Redis, Cloudflare Durable Objects, custom Workers KV | In-memory broken on Workers (B-04). KV: native, free tier (100k reads/day), TTL support. Upstash: cost, extra dependency. Durable Objects: overkill for simple counters. |
| **Session Storage** | D1 `sessions` table (current) → **Cloudflare KV (planned)** | D1 only, HTTP-only cookies only (stateless), JWT in cookie | D1: works but round-trip on every request. KV: native TTL, no cleanup cron, survives isolate churn. Stateless JWT: no revocation, larger cookies. |
| **Audit Logs** | D1 `audit_logs` table (current) → **Cloudflare Logs/R2 (planned)** | D1 only, external SIEM, immutable ledger | D1: queryable, relational. Cloudflare Logs: managed, immutable, cheaper at scale. Hash chains: complexity not justified for MVP. |

---

## Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| **Custom auth vulnerabilities** | High | Critical | 1. bcrypt cost 12, 32-byte tokens, SHA-256 storage — follows OWASP. 2. Rate limiting on auth endpoints (5 req/min, 15-min lockout). 3. Account lockout after 5 failed attempts. 4. CSRF protection on all state-changing routes. 5. Security headers (CSP, HSTS, X-Frame-Options). 6. **Plan**: Migrate to Auth.js v5 when D1 adapter stabilizes. |
| **In-memory rate limiter broken on Workers** | Certain | High | **Immediate**: Replace with Cloudflare KV (`checkRateLimit` uses KV namespace). KV provides native TTL, survives isolate churn, free tier sufficient for 10k users. |
| **D1 10GB limit exceeded** | Low (at 10k users) | Medium | Estimate: 10k users × 100 notes × 2KB = 2GB. Monitor via Cloudflare dashboard. Archive old notes to R2 if needed. |
| **D1 single-region latency** | Certain | Medium | Accept for MVP. Non-US users see 100-200ms added latency. Future: read replicas when available, or migrate to Turso. |
| **CPU budget exceeded (bcrypt + D1 in 10ms)** | Medium | High | Profile on Workers. If p95 > 8ms: reduce bcrypt to cost 10, add `SESSION_SECRET` caching, consider service binding for crypto. |
| **Tiptap XSS via malicious JSON** | Low | High | Client-side DOMPurify on render. Server stores raw JSON (no sanitization — would break fidelity). CSP `script-src 'self'` prevents script execution. |
| **Admin panel exposure** | Low | Critical | `requireAdmin()` on all `/admin/*` routes + middleware. CSRF on all mutations. Self-deletion and last-admin deletion blocked. Audit log on all admin actions. |
| **OpenNext adapter maturity** | Medium | Medium | Pin `@opennextjs/cloudflare` version. Test upgrades in staging. Fallback: static export + Workers Sites if adapter breaks. |
| **Session token leakage via logs** | Low | Medium | Never log session tokens. Hash before storage. Middleware only reads cookie, never logs value. |
| **Audit log tampering** | Low | Medium | Hash chains deferred (see Alternatives). For MVP: D1 `audit_logs` is append-only via application logic. Future: Cloudflare Logs immutable stream. |
| **Email provider vendor lock-in** | N/A (Non-Goal) | N/A | Email verification and password reset are Non-Goals for MVP. When added: abstract behind interface, support Resend/SendGrid/SES. |
| **Dependency on Cloudflare proprietary services** | Certain | Medium | D1, KV, R2, Pages are Cloudflare-specific. Migration path: Drizzle supports libSQL (Turso), PostgreSQL, MySQL. KV → Upstash Redis. R2 → S3. |

---

## Functional Requirements

### FR-1: User Authentication
- **FR-1.1**: Users register with email, name, password
- **FR-1.2**: Password minimum 8 chars, 1 upper, 1 lower, 1 number, 1 special
- **FR-1.3**: Users login with email/password
- **FR-1.4**: "Remember me" extends session from 7 to 30 days
- **FR-1.5**: Sessions stored in D1, token hashed with SHA-256
- **FR-1.6**: Logout invalidates session server-side

### FR-2: Note Management
- **FR-2.1**: Authenticated users create notes with title, content, category, tags
- **FR-2.2**: Rich text content via Tiptap editor (JSON output)
- **FR-2.3**: Users list their notes with pagination, search, filter by category/pinned/archived
- **FR-2.4**: Users update/delete own notes only
- **FR-2.5**: Pin/archive toggles for organization

### FR-3: Admin Functions
- **FR-3.1**: Admins list all users with search, pagination
- **FR-3.2**: Admins change user role (user↔admin)
- **FR-3.3**: Admins enable/disable user accounts
- **FR-3.4**: Admins delete users (cascades to notes, sessions)
- **FR-3.5**: Admins view all notes across users
- **FR-3.6**: Admins view audit log of admin actions
- **FR-3.7**: Admins see dashboard statistics

### FR-4: Security
- **FR-4.1**: All passwords hashed with bcrypt cost 12
- **FR-4.2**: Session tokens cryptographically random (32 bytes)
- **FR-4.3**: Route protection via middleware + server action validation
- **FR-4.4**: Role-based access control enforced at API and UI level
- **FR-4.5**: Input validation on all mutations via Zod

---

## Non-Functional Requirements

### NFR-1: Performance
- **NFR-1.1**: Page load < 2s on 3G
- **NFR-1.2**: API p95 < 500ms
- **NFR-1.3**: Build time < 3min on Cloudflare Pages

### NFR-2: Security
- **NFR-2.1**: No critical/high vulnerabilities in production
- **NFR-2.2**: Session cookies: HttpOnly, Secure, SameSite=Strict
- **NFR-2.3**: Rate limiting: 5 req/min on auth endpoints (15-min block on abuse)
- **NFR-2.4**: CSP headers preventing XSS (nonce-based for inline scripts)

### NFR-3: Reliability
- **NFR-3.1**: 99.9% uptime SLA (Cloudflare Pages SLA)
- **NFR-3.2**: Automatic D1 backup (Cloudflare managed)
- **NFR-3.3**: Graceful degradation if D1 unavailable — read-only mode with stale-while-revalidate via R2 cache

### NFR-4: Scalability
- **NFR-4.1**: Support 10k+ users on Cloudflare free tier
- **NFR-4.2**: Horizontal scaling via Cloudflare Workers (automatic)

---

## Technical Constraints

| Constraint | Detail |
|------------|--------|
| Runtime | Cloudflare Workers (Node.js compat mode) |
| Database | D1 (SQLite), 10GB limit |
| Bundle Size | < 1MB worker script |
| CPU Time | 10ms per request (Workers limit) |
| Memory | 128MB per worker |

---

## API Contracts

### Auth Endpoints

#### POST /api/auth/login
```typescript
// Request
{ email: string, password: string, rememberMe?: boolean }

// Success Response
{ success: true, redirectTo: "/dashboard" | "/admin", user: { id, name, email, role } }

// Error Responses
{ error: "Invalid email or password" }                    // 401
{ error: "Account temporarily locked...", retryAfter: 900 } // 429
{ error: "Too many login attempts...", retryAfter: 60 }    // 429
```

#### POST /api/auth/signup
```typescript
// Request
{ name: string, email: string, password: string, confirmPassword: string }

// Success Response
{ success: true, user: { id, name, email } }

// Error Responses
{ error: "An account with this email already exists" }    // 409
{ error: "Too many signup attempts...", retryAfter: 60 }  // 429
```

#### POST /api/auth/logout
```typescript
// Response
{ success: true }
```

### Notes Endpoints

#### GET /api/notes
```typescript
// Query Params
page?: number (default 1)
pageSize?: number (default 20, max 100)
search?: string (wildcards % _ escaped)
category?: string
archived?: boolean
pinned?: boolean

// Response
{
  notes: Note[],
  pagination: { page, pageSize, total, totalPages }
}

type Note = {
  id: string
  title: string
  content: string          // Tiptap JSON, sanitized
  category: string | null
  tags: string[]           // parsed from JSON string
  isPinned: boolean
  isArchived: boolean
  updatedAt: string        // ISO 8601
  createdAt: string        // ISO 8601
}
```

#### POST /api/notes
```typescript
// Request
{ title: string, content: string, category?: string, tags?: string[], isPinned?: boolean, isArchived?: boolean }

// Response
{ success: true, note: Note }
```

#### PATCH /api/notes/[id]
```typescript
// Request (partial)
{ title?: string, content?: string, category?: string, tags?: string[], isPinned?: boolean, isArchived?: boolean }

// Response
{ success: true, note: Note }
```

#### DELETE /api/notes/[id]
```typescript
// Response
{ success: true }
```

### Admin Endpoints

#### GET /api/admin/users
```typescript
// Query Params
page?: number (default 1)
pageSize?: number (default 20, max 100)
search?: string

// Response
{
  users: AdminUser[],
  pagination: { page, pageSize, total, totalPages }
}

type AdminUser = {
  id: string
  name: string
  email: string
  role: "user" | "admin"
  status: "active" | "disabled"
  createdAt: string
  lastLoginAt: string | null
  // passwordHash EXCLUDED explicitly
}
```

#### PATCH /api/admin/users/[id]
```typescript
// Request
{ role?: "user" | "admin", status?: "active" | "disabled" }

// Response
{ success: true }

// Errors
{ error: "Invalid role" }                    // 400
{ error: "Invalid status" }                  // 400
{ error: "You cannot delete your own account" } // 400
{ error: "Cannot delete the last admin user" }  // 400
```

#### DELETE /api/admin/users/[id]
```typescript
// Response
{ success: true }
```

#### GET /api/admin/notes
```typescript
// Query Params (same as GET /api/notes + userId)
// Response: { notes: NoteWithUser[], pagination }

// NoteWithUser extends Note with { user: { id, name, email } }
```

#### GET /api/admin/audit-logs
```typescript
// Query Params
page?: number (default 1)
pageSize?: number (default 50, max 200)
action?: string          // enum: see Audit Log Vocabulary
targetType?: string      // enum: "user" | "note" | "settings"
targetId?: string
adminId?: string
from?: string            // ISO 8601
to?: string              // ISO 8601

// Response
{
  logs: AuditLogEntry[],
  pagination: { page, pageSize, total, totalPages }
}

type AuditLogEntry = {
  id: string
  adminId: string | null
  adminEmail: string | null
  action: AuditAction
  targetType: AuditTargetType
  targetId: string | null
  details: AuditDetails
  createdAt: string
}

type AuditAction = 
  | "user.create" | "user.update" | "user.delete"
  | "user.role.change" | "user.status.change"
  | "note.create" | "note.update" | "note.delete"
  | "settings.update"

type AuditTargetType = "user" | "note" | "settings"

type AuditDetails = 
  | { email: string; role: string }                           // user.create
  | { field: "role" | "status"; old: string; new: string }   // user.update
  | { email: string; role: string }                           // user.delete
  | { title: string }                                         // note.*
  | { key: string; old: unknown; new: unknown }              // settings.update
```

---

## Database Schema (Logical)

### Users
| Column | Type | Constraints |
|--------|------|-------------|
| id | TEXT | PK, UUID v4 |
| name | TEXT | NOT NULL |
| email | TEXT | NOT NULL, UNIQUE |
| password_hash | TEXT | NOT NULL |
| role | TEXT | NOT NULL, ENUM('user','admin'), DEFAULT 'user' |
| status | TEXT | NOT NULL, ENUM('active','disabled'), DEFAULT 'active' |
| failed_login_attempts | INTEGER | NOT NULL, DEFAULT 0 |
| locked_until | INTEGER | NULLABLE, unix timestamp ms |
| last_login_at | INTEGER | NULLABLE, unix timestamp ms |
| created_at | INTEGER | NOT NULL, DEFAULT unixepoch() |
| updated_at | INTEGER | NOT NULL, DEFAULT unixepoch() |

### Notes
| Column | Type | Constraints |
|--------|------|-------------|
| id | TEXT | PK, UUID v4 |
| user_id | TEXT | NOT NULL, FK → users(id) ON DELETE CASCADE |
| title | TEXT | NOT NULL, DEFAULT 'Untitled' |
| content | TEXT | NOT NULL, DEFAULT '' (Tiptap JSON) |
| category | TEXT | NULLABLE |
| tags | TEXT | NULLABLE, JSON string array |
| is_pinned | INTEGER | NOT NULL, DEFAULT 0 (boolean) |
| is_archived | INTEGER | NOT NULL, DEFAULT 0 (boolean) |
| created_at | INTEGER | NOT NULL, DEFAULT unixepoch() |
| updated_at | INTEGER | NOT NULL, DEFAULT unixepoch() |

**Indexes**: `idx_notes_user_id`, `idx_notes_user_id_updated_at`, `idx_notes_user_id_category`

### Sessions
| Column | Type | Constraints |
|--------|------|-------------|
| id | TEXT | PK, UUID v4 |
| user_id | TEXT | NOT NULL, FK → users(id) ON DELETE CASCADE |
| session_token_hash | TEXT | NOT NULL, UNIQUE (SHA-256 hex) |
| expires_at | INTEGER | NOT NULL, unix timestamp ms |
| created_at | INTEGER | NOT NULL, DEFAULT unixepoch() |

**Indexes**: `idx_sessions_user_id`, `idx_sessions_expires_at`

### Audit Logs
| Column | Type | Constraints |
|--------|------|-------------|
| id | TEXT | PK, UUID v4 |
| admin_id | TEXT | NULLABLE, FK → users(id) ON DELETE SET NULL |
| action | TEXT | NOT NULL, ENUM (see AuditAction) |
| target_type | TEXT | NOT NULL, ENUM (see AuditTargetType) |
| target_id | TEXT | NULLABLE |
| details | TEXT | NOT NULL, JSON (see AuditDetails) |
| created_at | INTEGER | NOT NULL, DEFAULT unixepoch() |

**Indexes**: `idx_audit_logs_admin_id`, `idx_audit_logs_action`, `idx_audit_logs_created_at`, `idx_audit_logs_target_type_target_id`

### Note Tags (Normalized - Future Migration)
| Column | Type | Constraints |
|--------|------|-------------|
| note_id | TEXT | PK, FK → notes(id) ON DELETE CASCADE |
| tag | TEXT | PK, NOT NULL |

**Index**: `idx_note_tags_tag` — enables efficient tag-based queries

---

## Deployment Specification

### Build Process
1. `pnpm install --frozen-lockfile` (`.npmrc` allows `esbuild` and `workerd` builds)
2. `pnpm build` → Next.js compiles to `.next/`
3. `@opennextjs/cloudflare` adapts `.next/` to Cloudflare Workers format
4. `wrangler pages deploy` uploads to Cloudflare Pages

### Wrangler Configuration
```toml
name = "secure-note"
compatibility_date = "2026-11-11"
compatibility_flags = ["nodejs_compat"]

[[d1_databases]]
binding = "DB"
database_name = "secure-note-db"
# database_id: obtained via `wrangler d1 create secure-note-db`
# Run `wrangler d1 list` to find your database_id and fill it in

[vars]
NEXT_PUBLIC_APP_URL = "https://secure-note.pages.dev"
NEXT_PUBLIC_SITE_NAME = "secure-note"

[build]
command = "pnpm build"

# KV namespace for rate limiting (create via `wrangler kv:namespace create RATE_LIMIT`)
[[kv_namespaces]]
binding = "RATE_LIMIT"
id = "<your-kv-namespace-id>"
```

### OpenNext Configuration
```typescript
import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";

export default defineCloudflareConfig({
  incrementalCache: r2IncrementalCache,
});
```

**Purpose**: `r2IncrementalCache` stores Next.js incremental build artifacts in R2 (object storage) instead of local filesystem. This enables:
- Multi-instance deployments (Workers scale horizontally)
- Cache persistence across deployments
- Faster cold starts (pre-built chunks in R2)

**Cache Invalidation**: Automatic on redeploy. OpenNext generates new cache keys per build. Old cache entries expire via R2 lifecycle rules (configured separately).

---

## Security Specification

### Authentication Flow
```
1. User submits credentials → POST /api/auth/login
2. Server validates bcrypt hash (cost 12)
3. generateSessionToken() → 32 random bytes (crypto.getRandomValues)
4. hashSessionToken() → SHA-256 hex
5. Store hash in sessions table with expiry (7d default, 30d rememberMe)
6. Set cookie: secure-note_session=plaintoken; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800|2592000
7. Return redirect to /dashboard (user) or /admin (admin)
8. Rotate CSRF token, set in separate cookie
```

### Authorization Matrix

| Resource | Anonymous | User | Admin |
|----------|-----------|------|-------|
| /auth/* | ✅ | ❌ (redirect) | ❌ (redirect) |
| /dashboard | ❌ | ✅ | ✅ |
| /notes/* | ❌ | ✅ (own) | ✅ (all) |
| /settings | ❌ | ✅ | ✅ |
| /admin/* | ❌ | ❌ | ✅ |
| /api/admin/* | ❌ | ❌ | ✅ |

### Threat Model & Mitigations

| Threat | Mitigation | Status |
|--------|------------|--------|
| Credential stuffing | Rate limiting (5 req/min, 15-min lockout), bcrypt cost 12, account lockout after 5 failures | ✅ Implemented |
| Session hijacking | HttpOnly, Secure, SameSite=Strict, SHA-256 storage, short TTL | ✅ Implemented |
| SQL injection | Drizzle parameterized queries (no raw SQL) | ✅ Implemented |
| XSS | CSP headers (nonce-based), React auto-escape, DOMPurify on Tiptap render | ✅ Implemented |
| CSRF | SameSite=Strict, double-submit cookie on all state-changing fetch/API routes | ✅ Implemented |
| Privilege escalation | requireAdmin() on all admin routes + middleware role check | ✅ Implemented |
| Audit log tampering | Append-only via app logic; Cloudflare Logs for immutable archive (future) | ⚠️ Deferred |
| Search injection | Wildcard sanitization (`%` → `\%`, `_` → `\_`) in buildSearchPattern | ✅ Implemented |
| Error information leakage | Sanitized error responses via createErrorResponse (no stack traces in prod) | ✅ Implemented |

### Rate Limiting Implementation
- **Storage**: Cloudflare KV namespace `RATE_LIMIT` (not in-memory)
- **Key**: `ratelimit:{endpoint}:{identifier}` where identifier = IP + endpoint
- **Algorithm**: Fixed window with TTL (KV `expirationTtl`)
- **Limits**:
  - `/api/auth/login`: 5 req/min, 15-min block on exceed
  - `/api/auth/signup`: 5 req/min, 15-min block on exceed
  - `/api/auth/forgot-password`: 3 req/hour
  - `/api/auth/reset-password`: 3 req/hour

---

## Testing Strategy

### Unit Tests
- Auth functions: hashPassword, verifyPassword, generateSessionToken, hashSessionToken
- Validation schemas: signupSchema, loginSchema, noteSchema, userRoleSchema, userStatusSchema
- Utility functions: buildSearchPattern, sanitizeSearchQuery, sanitizeError, createErrorResponse
- CSRF: generateCsrfToken, validateCsrfToken

### Integration Tests
- Auth flow: signup → login → session validation → logout
- Notes CRUD: create → list (with pagination/search/filter) → update → delete
- Ownership enforcement: user A cannot access user B's notes
- Admin actions: role change, status change, user delete (with self/last-admin protection)
- Audit logging: verify entries written for each admin action

### E2E Tests
- Critical user journeys: signup → create note → edit → pin → archive → delete
- Admin panel workflows: list users → promote → disable → delete (not last admin)
- Session persistence: refresh page, stay logged in
- Rate limiting: exceed login attempts → observe lockout → wait → retry

---

## Monitoring & Observability

- **Logs**: Cloudflare Pages observability enabled (Workers logs)
- **Errors**: Console errors captured in Cloudflare dashboard; sanitized in production
- **Performance**: Web Vitals via Cloudflare analytics
- **Database**: D1 query stats in Cloudflare dashboard (rows read/written, latency)
- **Rate Limiting**: KV namespace metrics (hits, misses, evictions)

---

## Rollback Procedure

1. **Cloudflare Pages**: Previous deployment available via dashboard → "Rollback" button
2. **D1**: Point-in-time recovery via Cloudflare dashboard (7-day retention on free tier)
3. **DNS**: No changes required (uses `*.pages.dev` subdomain)
4. **KV**: Rate limit data is ephemeral; no rollback needed (auto-expires)

---

## Open Questions

1. **Email verification**: Required for production? (Currently Non-Goal)
2. **Password reset**: Token delivery via email provider? (Resend, SendGrid, SES?) (Non-Goal)
3. **File uploads**: Images via Tiptap need R2/S3 integration (Non-Goal)
4. **Multi-region**: D1 single-region; read replicas not yet available (Non-Goal)
5. **Audit log immutable storage**: Migrate to Cloudflare Logs/R2 when volume justifies (Deferred)

---

## Implementation Plan Reference

Detailed implementation steps, task breakdown, and sequencing are documented in `IMPLEMENTATION_PLAN.md`.

## Deployment Guide Reference

Operational procedures, environment setup, and troubleshooting are documented in `DEPLOYMENT.md`.