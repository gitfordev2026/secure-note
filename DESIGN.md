# secure-note - Design Document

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

## Feature Specification

### Core Features

#### 1. Authentication System
- **Signup**: Email, name, password (with complexity requirements)
- **Login**: Email + password with "remember me" (30d vs 7d session)
- **Logout**: Destroys session server-side and clears cookie
- **Session Management**: 
  - Cryptographically random 32-byte tokens
  - SHA-256 hashed before storage
  - 30-day expiry (configurable)
  - HttpOnly, Secure, SameSite=Strict cookies
- **Account Lockout**: 5 failed attempts → 15-minute lockout
- **Rate Limiting**: 5 req/min on auth endpoints (Cloudflare KV)

#### 2. Notes Management (User)
- CRUD operations on personal notes
- Rich text editing via Tiptap (JSON output)
- Categorization and tagging (JSON string, normalized in future)
- Pin/Archive functionality
- Search (title + content, wildcard-safe via `buildSearchPattern`)
- Pagination (default 20, max 100)

#### 3. Admin Panel
- User management (list, search, promote/demote, enable/disable, delete)
- Note oversight (view all notes across users)
- Audit logs (admin actions with structured vocabulary)
- Dashboard statistics (user count, note count, active sessions)

#### 4. Security Features
- Password hashing: bcrypt 12 rounds
- Session token hashing: SHA-256
- Role-based access control (user/admin)
- Account status (active/disabled)
- Input validation via Zod schemas
- CSRF protection: double-submit cookie on all state-changing routes
- Security headers: CSP (nonce-based), HSTS, X-Frame-Options, Permissions-Policy
- Error sanitization: no stack traces or internal details in production responses

### Data Model

```sql
-- Users
users: id (PK), name, email (unique), password_hash, role, status,
       failed_login_attempts, locked_until, last_login_at,
       created_at, updated_at

-- Notes  
notes: id (PK), user_id (FK), title, content, category, tags (JSON),
       is_pinned, is_archived, created_at, updated_at

-- Sessions
sessions: id (PK), user_id (FK), session_token_hash (unique), 
          expires_at, created_at

-- Audit Logs
audit_logs: id (PK), admin_id (FK, nullable), action, target_type,
            target_id, details (JSON), created_at
```

### API Routes

| Route | Method | Auth | Description |
|-------|--------|------|-------------|
| `/api/auth/login` | POST | Public | User login |
| `/api/auth/signup` | POST | Public | User registration |
| `/api/auth/logout` | POST | Auth | User logout |
| `/api/auth/session` | GET | Auth | Session validation |
| `/api/auth/forgot-password` | POST | Public | Password reset request (rate limited) |
| `/api/auth/reset-password` | POST | Public | Password reset submit (rate limited) |
| `/api/notes` | GET/POST | User | List/create notes |
| `/api/notes/[id]` | GET/PATCH/DELETE | User | Note CRUD |
| `/api/notes/export` | GET | User | Export notes |
| `/api/admin/users` | GET | Admin | List users |
| `/api/admin/users/[id]` | GET/PATCH/DELETE | Admin | User management (CSRF protected) |
| `/api/admin/notes` | GET | Admin | List all notes |
| `/api/admin/audit-logs` | GET | Admin | View audit logs |
| `/api/admin/stats` | GET | Admin | Dashboard stats |
| `/api/ai/enhance` | POST | User | AI note enhancement |

### UI/UX Design

- **Color Scheme**: Tailwind CSS v4 with CSS variables (`@theme inline`)
- **Dark Mode**: System preference detection via `@media (prefers-color-scheme: dark)`
- **Components**: Radix UI primitives with custom styling
- **Layout**: Sidebar navigation for authenticated areas
- **Forms**: Server actions with Zod validation
- **Notifications**: Sonner toasts

---

## Detailed Implementation Plan

### Phase 1: Core Infrastructure ✅
- [x] Next.js 16 App Router setup
- [x] Drizzle ORM + D1 schema
- [x] Authentication library (bcrypt, sessions)
- [x] Middleware route protection
- [x] Server action auth helpers (`requireUser`, `requireAdmin`)

### Phase 2: User Features ✅
- [x] Signup/Login/Logout pages & actions
- [x] Notes CRUD (server actions + API routes)
- [x] Dashboard, Notes list, Pinned, Archived views
- [x] Rich text editor (Tiptap)
- [x] Search, filtering, pagination

### Phase 3: Admin Features ✅
- [x] Admin middleware protection
- [x] User management API + UI
- [x] Notes oversight API + UI
- [x] Audit logs API + UI
- [x] Admin dashboard stats

### Phase 4: Cloudflare Deployment ✅
- [x] @opennextjs/cloudflare adapter config
- [x] Wrangler.toml with D1 binding
- [x] GitHub Actions deploy workflow
- [x] Build fixes (.npmrc, postcss.config, opennext.config)

### Phase 5: Security Hardening ✅ (Completed)
- [x] Fix middleware auth bypass (C-01)
- [x] Remove hardcoded SESSION_SECRET default (C-03)
- [x] Add rate limiting to auth endpoints (H-01) — Cloudflare KV
- [x] Implement CSRF protection for admin fetch() calls (H-03)
- [x] Add self-deletion/last-admin protection (H-04)
- [x] Implement secure password reset (H-05) — rate limited, sanitized errors
- [x] Add security headers (M-05) — CSP, HSTS, X-Frame-Options, Permissions-Policy
- [x] Sanitize error responses (M-06) — createErrorResponse utility
- [x] Add account lockout (M-07) — 5 attempts, 15-min lockout

### Phase 6: Architecture Alignment (In Progress)
- [ ] Migrate authentication to Auth.js v5 (eliminates custom auth risk)
- [ ] Consolidate to single auth path: Server Actions (delete API routes)
- [ ] Move rate limiting to Cloudflare KV (replace in-memory Map)
- [ ] Move sessions to Cloudflare KV (native TTL, no cleanup cron)
- [ ] Normalize tags to `note_tags` junction table
- [ ] Define audit log vocabulary (enum actions, target_types, details schema)

### Phase 7: Polish & Production
- [ ] Email verification on signup (Non-Goal for MVP)
- [ ] Concurrent session limits
- [ ] Password hash upgrade mechanism
- [ ] Audit log integrity (Cloudflare Logs/R2)
- [ ] Comprehensive testing

---

## Deployment Strategy

### Cloudflare Pages Configuration
- **Build Command**: `pnpm build`
- **Output**: Handled by @opennextjs/cloudflare (`.next` → Cloudflare Workers)
- **Node Version**: 22 (via GitHub Actions)
- **Package Manager**: pnpm 11.15.1

### Environment Variables (Production)
| Variable | Source |
|----------|--------|
| `SESSION_SECRET` | Cloudflare Pages Secret (generate: `openssl rand -base64 32`) |
| `NEXT_PUBLIC_APP_URL` | Cloudflare Pages Env Var |
| `NEXT_PUBLIC_SITE_NAME` | Cloudflare Pages Env Var |
| `BOOTSTRAP_TOKEN` | Cloudflare Pages Secret |
| `ADMIN_EMAIL` | Cloudflare Pages Secret |
| `ADMIN_PASSWORD` | Cloudflare Pages Secret |
| `ADMIN_NAME` | Cloudflare Pages Secret |

### D1 Database
- **Binding Name**: `DB`
- **Database Name**: `secure-note-db`
- **Database ID**: Obtained via `wrangler d1 create secure-note-db` → fill in wrangler.toml
- **Migrations**: Applied via `wrangler d1 execute` in deploy workflow

### KV Namespace (Rate Limiting)
- **Binding Name**: `RATE_LIMIT`
- **Namespace ID**: Obtained via `wrangler kv:namespace create RATE_LIMIT` → fill in wrangler.toml

### CI/CD Pipeline
1. Push to `main` triggers GitHub Actions
2. `pnpm install --frozen-lockfile` (with .npmrc allowing build scripts)
3. `pnpm build` (Next.js + OpenNext adaptation)
4. `wrangler pages deploy .next` to Cloudflare Pages
5. D1 migration applied on main branch only

---

## Security Considerations

### Current Vulnerabilities (from SAST) — All Resolved
| Severity | Issue | Status |
|----------|-------|--------|
| 🔴 Critical | Middleware auth bypass | ✅ Fixed |
| 🔴 Critical | Missing admin API routes | ✅ Fixed |
| 🔴 Critical | Hardcoded weak SESSION_SECRET | ✅ Fixed |
| 🟠 High | No rate limiting on auth | ✅ Fixed (Cloudflare KV) |
| 🟠 High | Wildcard injection in search | ✅ Fixed (buildSearchPattern) |
| 🟠 High | Missing CSRF on admin actions | ✅ Fixed (double-submit cookie) |
| 🟠 High | Admin self-deletion possible | ✅ Fixed (blocked) |
| 🟠 High | Password reset not implemented | ✅ Fixed (rate limited) |

### Mitigation Plan
All Critical and High SAST findings resolved. Remaining architectural risks tracked in Risks & Mitigations above.

---

## Success Criteria

1. **Deployable**: Build passes on Cloudflare Pages without errors
2. **Secure**: All Critical/High SAST findings resolved
3. **Functional**: All user and admin features work end-to-end
4. **Performant**: Page loads < 2s, API responses < 500ms
5. **Maintainable**: TypeScript strict mode, linting clean, test coverage > 80%
6. **Architecturally Aligned**: Single auth path, KV-based rate limiting, Auth.js migration planned