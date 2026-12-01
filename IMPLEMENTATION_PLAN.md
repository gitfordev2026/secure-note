# secure-note - Implementation Plan

This document contains detailed implementation steps, task breakdown, and sequencing. The design rationale lives in `DESIGN.md` and `SPEC.md`.

---

## Phase 0: Repository Setup (Complete)

- [x] Next.js 16 App Router with TypeScript strict mode
- [x] pnpm 11.15.1 workspace configuration
- [x] Tailwind CSS v4 with `@theme inline` syntax
- [x] ESLint + Prettier + Husky pre-commit hooks
- [x] GitHub Actions CI workflow

---

## Phase 1: Core Infrastructure (Complete)

### 1.1 Database Schema (Drizzle + D1)
**Files**: `src/db/schema.ts`, `src/db/migrations/`
- [x] `users` table with: id, name, email, passwordHash, role, status, failedLoginAttempts, lockedUntil, lastLoginAt, createdAt, updatedAt
- [x] `notes` table with: id, userId (FK), title, content, category, tags (JSON), isPinned, isArchived, createdAt, updatedAt
- [x] `sessions` table with: id, userId (FK), sessionTokenHash (unique), expiresAt, createdAt
- [x] `auditLogs` table with: id, adminId (FK, nullable), action, targetType, targetId, details (JSON), createdAt
- [x] Indexes: user_id on notes/sessions, expiresAt on sessions, admin_id/action/createdAt on auditLogs

### 1.2 Database Connection
**Files**: `src/db/connection.ts`, `src/db/index.ts`
- [x] `createDb({ DB, SESSION_SECRET })` factory for per-request Drizzle instance
- [x] D1 binding injected via Wrangler `[[d1_databases]]` → `process.env.DB`
- [x] Transaction helper for multi-table writes

### 1.3 Authentication Library
**Files**: `src/lib/auth.ts`, `src/lib/crypto.ts`
- [x] `hashPassword(password)` → bcrypt cost 12
- [x] `verifyPassword(password, hash)` → bcrypt compare
- [x] `generateSessionToken()` → 32 bytes `crypto.getRandomValues`
- [x] `hashSessionToken(token)` → SHA-256 hex
- [x] `createSession(db, userId)` → inserts session, returns plain token
- [x] `validateSession(db, token)` → looks up hash, checks expiry, returns user
- [x] `deleteSession(db, token)` → invalidates on logout

### 1.4 Middleware Route Protection
**Files**: `src/middleware.ts`
- [x] Runs on all routes except `/api/auth/*`, `/_next/*`, `/favicon.ico`
- [x] Reads `secure-note_session` cookie
- [x] Calls `validateSessionEdge()` against D1
- [x] Sets `x-user-id`, `x-user-role` headers
- [x] Redirects unauthenticated from protected routes
- [x] Redirects authenticated from `/login`, `/signup`
- [x] Security headers: CSP, HSTS, X-Frame-Options, Permissions-Policy

### 1.5 Server Action Auth Helpers
**Files**: `src/server/auth.ts`
- [x] `requireUser()` → throws if no valid session, returns user
- [x] `requireAdmin()` → calls `requireUser()`, throws if not admin
- [x] `getSession()` → optional session for layout data

---

## Phase 2: User Features (Complete)

### 2.1 Auth Pages & Actions
**Files**: 
- `src/app/(auth)/login/page.tsx`, `src/app/(auth)/signup/page.tsx`
- `src/server/actions/auth/login.ts`, `src/server/actions/auth/signup.ts`
- `src/server/actions/auth/logout.ts`
- `src/app/api/auth/login/route.ts`, `src/app/api/auth/signup/route.ts`, `src/app/api/auth/logout/route.ts`

**Implemented**:
- [x] Login form with email/password/rememberMe
- [x] Signup form with name/email/password/confirmPassword
- [x] Zod validation schemas (`loginSchema`, `signupSchema`)
- [x] Server Actions for form submissions (primary path)
- [x] API routes as fallback (to be removed — see Phase 6)
- [x] Rate limiting: 5 req/min, 15-min block (Cloudflare KV)
- [x] Account lockout: 5 failed attempts → 15-min lockout
- [x] CSRF protection on all state-changing routes
- [x] Session cookie: HttpOnly, Secure, SameSite=Strict
- [x] CSRF token rotation on successful auth

### 2.2 Notes Management
**Files**:
- `src/app/(dashboard)/notes/page.tsx`, `src/app/(dashboard)/notes/[id]/page.tsx`
- `src/server/actions/notes.ts`
- `src/app/api/notes/route.ts`, `src/app/api/notes/[id]/route.ts`
- `src/components/notes/NoteEditor.tsx`, `src/components/notes/NoteList.tsx`

**Implemented**:
- [x] Create note: title (required), content (Tiptap JSON), category, tags[], isPinned, isArchived
- [x] List notes: pagination (20 default, 100 max), search (title+content), filter (category/pinned/archived)
- [x] Search wildcard sanitization: `%` → `\%`, `_` → `\_` via `buildSearchPattern()`
- [x] Update note: partial updates, ownership check
- [x] Delete note: ownership check, cascade not needed (own notes only)
- [x] Pin/Archive toggles
- [x] Rich text editor: Tiptap with basic marks (bold, italic, code, link) and blocks (heading, paragraph, list, codeBlock)

### 2.3 Dashboard & Views
**Files**: `src/app/(dashboard)/dashboard/page.tsx`, `src/app/(dashboard)/pinned/page.tsx`, `src/app/(dashboard)/archived/page.tsx`
- [x] Dashboard: stats cards + recent notes
- [x] Pinned view: filtered list
- [x] Archived view: filtered list
- [x] Responsive sidebar navigation

---

## Phase 3: Admin Features (Complete)

### 3.1 Admin Middleware & Guards
**Files**: `src/middleware.ts` (admin check), `src/server/auth.ts` (`requireAdmin`)
- [x] Middleware checks `x-user-role === 'admin'` for `/admin/*` routes
- [x] `requireAdmin()` throws 403 if not admin

### 3.2 User Management
**Files**: 
- `src/app/admin/users/page.tsx`
- `src/server/actions/admin.ts`
- `src/app/api/admin/users/route.ts`, `src/app/api/admin/users/[id]/route.ts`
- `src/components/admin/UserTable.tsx`, `src/components/admin/UserForm.tsx`

**Implemented**:
- [x] List users: pagination, search (name/email), role badge, status badge
- [x] Promote/demote: role change (user ↔ admin)
- [x] Enable/disable: status change (active ↔ disabled) — disables sessions on disable
- [x] Delete user: **CSRF protected**, blocks self-deletion, blocks last-admin deletion
- [x] Audit log on all actions

### 3.3 Notes Oversight
**Files**: `src/app/admin/notes/page.tsx`, `src/app/api/admin/notes/route.ts`
- [x] List all notes across users with user info
- [x] Same pagination/search/filter as user notes

### 3.4 Audit Logs
**Files**: `src/app/admin/audit-logs/page.tsx`, `src/app/api/admin/audit-logs/route.ts`
- [x] List audit logs with pagination
- [x] Filter by action, targetType, targetId, adminId, date range
- [x] Structured vocabulary (see SPEC.md Audit Log Vocabulary)

### 3.5 Admin Dashboard Stats
**Files**: `src/app/admin/page.tsx`, `src/app/api/admin/stats/route.ts`
- [x] Total users, active users, admin count
- [x] Total notes, notes today
- [x] Active sessions (last 24h)

---

## Phase 4: Cloudflare Deployment (Complete)

### 4.1 Build Configuration
**Files**: 
- `.npmrc` — `allowed-build-scripts=esbuild workerd`
- `postcss.config.mjs` — `@tailwindcss/postcss` plugin
- `opennext.config.ts` — `incrementalCache: r2IncrementalCache`
- `next.config.ts` — security headers, CSP, image domains
- `wrangler.toml` — D1 binding, KV namespace, vars

### 4.2 GitHub Actions Workflow
**Files**: `.github/workflows/deploy.yml`
- [x] `pnpm install --frozen-lockfile`
- [x] `pnpm build`
- [x] `wrangler pages deploy .next`
- [x] D1 migration on main branch only

### 4.3 Environment Setup
- [x] `SESSION_SECRET` → Cloudflare Pages Secret
- [x] `NEXT_PUBLIC_APP_URL` → Cloudflare Pages Env Var
- [x] `NEXT_PUBLIC_SITE_NAME` → Cloudflare Pages Env Var
- [x] `BOOTSTRAP_TOKEN` → Cloudflare Pages Secret
- [x] `ADMIN_EMAIL/PASSWORD/NAME` → Cloudflare Pages Secrets

---

## Phase 5: Security Hardening (Complete)

### 5.1 Critical Fixes
- [x] **C-01**: Middleware auth bypass — fixed `validateSessionEdge()` to properly check D1
- [x] **C-03**: Hardcoded SESSION_SECRET — `requireEnv()` throws if missing

### 5.2 High Fixes
- [x] **H-01**: Rate limiting on auth endpoints — Cloudflare KV implementation
- [x] **H-03**: CSRF protection for admin fetch() calls — double-submit cookie pattern
- [x] **H-04**: Self-deletion/last-admin protection — implemented in API route
- [x] **H-05**: Secure password reset — rate limited, sanitized errors (email delivery Non-Goal)

### 5.3 Medium Fixes
- [x] **M-05**: Security headers — CSP (nonce-based), HSTS, X-Frame-Options, Permissions-Policy
- [x] **M-06**: Sanitized error responses — `createErrorResponse()` utility
- [x] **M-07**: Account lockout — 5 failed attempts → 15-min lockout

---

## Phase 6: Architecture Alignment (In Progress)

### 6.1 Migrate to Auth.js v5 (Planned)
**Rationale**: Eliminates custom auth risk (B-02), provides D1 adapter, session management, CSRF, rate limiting, email providers.

**Tasks**:
- [ ] Install `@auth/drizzle-adapter`, `next-auth@beta`
- [ ] Configure Auth.js with Credentials provider + D1 adapter
- [ ] Migrate `users` schema to Auth.js compatible (add `emailVerified`, `accounts`, `sessions` tables)
- [ ] Replace custom `middleware.ts` auth with `auth()` from `next-auth`
- [ ] Replace `requireUser()`/`requireAdmin()` with `getServerSession()`
- [ ] Remove custom `src/lib/auth.ts`, `src/lib/crypto.ts`, `src/lib/rate-limit.ts`
- [ ] Remove custom `src/server/actions/auth/*.ts`
- [ ] Update `middleware.ts` to use Auth.js middleware
- [ ] Test: signup, login, logout, session persistence, role checks

**Effort**: 2-3 days
**Risk**: Auth.js D1 adapter maturity — may need workarounds

### 6.2 Consolidate to Single Auth Path: Server Actions (B-03)
**Decision**: Keep Server Actions, delete API routes (`/api/auth/*`)

**Rationale**: Next.js 16 Server Actions are first-class, integrate with form actions, work with middleware, no CORS issues.

**Tasks**:
- [ ] Delete `src/app/api/auth/login/route.ts`
- [ ] Delete `src/app/api/auth/signup/route.ts`
- [ ] Delete `src/app/api/auth/logout/route.ts`
- [ ] Delete `src/app/api/auth/forgot-password/route.ts`
- [ ] Delete `src/app/api/auth/reset-password/route.ts`
- [ ] Delete `src/app/api/auth/session/route.ts`
- [ ] Update `middleware.ts` to not exclude `/api/auth/*` (no longer exists)
- [ ] Update client forms to use Server Actions exclusively
- [ ] Remove `withCsrfProtection` from deleted routes
- [ ] Test: all auth flows work via Server Actions

**Effort**: 0.5 days
**Risk**: Low — Server Actions already implemented and working

### 6.3 Cloudflare KV Rate Limiting (B-04)
**Decision**: Replace in-memory `Map` with Cloudflare KV namespace

**Current**: `src/lib/rate-limit.ts` uses `Map` + `setInterval` cleanup — broken on Workers

**Tasks**:
- [ ] Create KV namespace: `wrangler kv:namespace create RATE_LIMIT`
- [ ] Add binding to `wrangler.toml`: `[[kv_namespaces]] binding = "RATE_LIMIT" id = "..."`
- [ ] Rewrite `src/lib/rate-limit.ts`:
  - [ ] `checkRateLimit(identifier, limiter)` → KV `get` + `put` with `expirationTtl`
  - [ ] `getClientIdentifier(request, endpoint)` → IP + endpoint
  - [ ] Pre-configured limiters: `auth` (5/min, 15min block), `passwordReset` (3/hour)
  - [ ] Return `{ allowed, retryAfter, remaining }`
- [ ] Update `src/app/api/auth/login/route.ts` → use KV rate limiter
- [ ] Update `src/app/api/auth/signup/route.ts` → use KV rate limiter
- [ ] Update `src/app/api/auth/forgot-password/route.ts` → use KV rate limiter
- [ ] Update `src/app/api/auth/reset-password/route.ts` → use KV rate limiter
- [ ] Update Server Actions auth to use KV rate limiter
- [ ] Remove in-memory `Map` and `setInterval` cleanup code
- [ ] Test: rate limiting works across multiple Workers isolates

**Effort**: 1 day
**Risk**: Low — KV is native, well-documented, free tier sufficient

### 6.4 Move Sessions to Cloudflare KV (Planned)
**Rationale**: Native TTL, no cleanup cron, survives isolate churn, faster than D1 round-trip

**Tasks**:
- [ ] Create KV namespace: `wrangler kv:namespace create SESSIONS`
- [ ] Add binding to `wrangler.toml`
- [ ] Rewrite `src/lib/auth.ts` session functions to use KV:
  - [ ] `createSession()` → KV `put` with `expirationTtl`
  - [ ] `validateSession()` → KV `get` + parse
  - [ ] `deleteSession()` → KV `delete`
- [ ] Remove `sessions` table from D1 schema (or keep for audit)
- [ ] Update `middleware.ts` `validateSessionEdge()` to use KV
- [ ] Test: login, session persistence, logout, expiry

**Effort**: 0.5 days
**Risk**: Low — KV TTL is atomic

### 6.5 Normalize Tags to Junction Table (M-12)
**Current**: `notes.tags` = JSON string in TEXT
**Target**: `note_tags` table with `(note_id, tag)` composite PK

**Tasks**:
- [ ] Add `note_tags` table to Drizzle schema
- [ ] Create migration
- [ ] Update `notes` CRUD to write/read from junction table
- [ ] Update search/filter to join `note_tags`
- [ ] Add index on `note_tags.tag`
- [ ] Backfill existing tags from JSON column
- [ ] Remove `tags` column from `notes` table (after backfill verified)

**Effort**: 0.5 days
**Risk**: Low — zero-downtime migration possible

### 6.6 Define Audit Log Vocabulary (B-06) — Complete in SPEC.md
**Status**: Documented in SPEC.md with enums and JSON schemas

**Tasks**:
- [ ] Add Zod schemas for `AuditAction`, `AuditTargetType`, `AuditDetails`
- [ ] Update `auditLogs` table `action`/`targetType` to use enum (Drizzle `pgEnum` equivalent)
- [ ] Update admin audit log API to validate/filter by enum
- [ ] Update admin UI to show human-readable action names

**Effort**: 0.25 days

---

## Phase 7: Polish & Production

### 7.1 Email Verification (Non-Goal for MVP)
- [ ] Add `emailVerified` column to users
- [ ] Integrate Resend/SendGrid email provider
- [ ] Send verification email on signup
- [ ] Block login until verified

### 7.2 Concurrent Session Limits
- [ ] Add `maxSessionsPerUser` setting (default 5)
- [ ] Enforce on `createSession()` — delete oldest if exceeded

### 7.3 Password Hash Upgrade Mechanism
- [ ] Track `passwordHashAlgorithm` on user (default 'bcrypt-12')
- [ ] On login, if algorithm outdated → rehash with current default

### 7.4 Audit Log Integrity (Cloudflare Logs/R2)
- [ ] Stream audit logs to Cloudflare Logs via Logpush
- [ ] Or: write to R2 with immutable object lock

### 7.5 Comprehensive Testing
- [ ] Unit tests: auth, validation, utilities (target >90%)
- [ ] Integration tests: auth flow, notes CRUD, admin actions (target >80%)
- [ ] E2E tests: critical user journeys (Playwright)
- [ ] Load test: 100 concurrent users on Workers

---

## Task Dependencies

```
Phase 6.1 (Auth.js) ──────┐
                          ├──→ Phase 6.2 (Consolidate Auth) ──→ Phase 6.3 (KV Rate Limit)
Phase 6.4 (KV Sessions) ──┘                          │
                                                     ├──→ Phase 6.5 (Normalize Tags)
Phase 6.6 (Audit Vocab) ─────────────────────────────┘
                                                     │
Phase 7.x (Polish) ─────────────────────────────────┘
```

**Critical Path**: 6.1 → 6.2 → 6.3 (Auth.js migration enables removal of custom rate limiter code)

---

## Effort Summary

| Phase | Tasks | Est. Days |
|-------|-------|-----------|
| 6.1 Auth.js Migration | 8 | 2-3 |
| 6.2 Consolidate Auth | 5 | 0.5 |
| 6.3 KV Rate Limiting | 8 | 1 |
| 6.4 KV Sessions | 6 | 0.5 |
| 6.5 Normalize Tags | 7 | 0.5 |
| 6.6 Audit Vocabulary | 4 | 0.25 |
| **Phase 6 Total** | **38** | **4.75** |
| Phase 7 Polish | 5 | 2-3 |
| **Grand Total** | | **~7-8 days** |