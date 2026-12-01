# Goldfish Review Report

**Target:** `SPEC.md` (`1-304`)

## Reviewer Status

| Reviewer | Status |
| --- | --- |
| `egm-zoom-out` (Stage 5 - Initial) | completed |
| `egm-inventive-catalyst` (Stage 5 - Initial) | completed |
| `egm-comprehension` (Stage 6 - FeatureRange 1-304) | completed |
| `egm-design` (Stage 7 - FeatureRange 1-304) | completed |
| `egm-structural` (Stage 7 - FeatureRange 1-304) | completed |
| `egm-style` (Stage 7 - FeatureRange 1-304) | completed |
| `egm-zoom-out` (Stage 8 - Intermediate) | completed |

---

## Traceability Matrix

This matrix maps raw findings from all reviewers to consolidated action items, deduplicated and grouped by severity.

### 🔴 BLOCKER

| ID | Consolidated Action Item | Source Findings (Reviewer: Scope) | Rationale |
|----|--------------------------|-----------------------------------|-----------|
| B-01 | **Add mandatory Feature Specification sections**: Problem Statement, Goals & Non-Goals, Alternatives Considered, Risks & Mitigations | structural: Missing 4/5 required headers per feature-spec-standard; design: Violates Alternatives Rule, missing Risks & Mitigations; zoom-out (Stage 8): No Problem Statement or Goals/Non-Goals | The Feature Specification reads as a feature inventory, not a design spec. Cannot pass Feature Specification Standard without these mandatory sections. |
| B-02 | **Rewrite authentication strategy**: Replace custom auth with Auth.js/NextAuth or fully justify custom implementation with documented risk acceptance | design: Alternatives Rule violation - zero evaluation of auth alternatives; inventive-catalyst: Custom auth as root cause of 6+ vulnerabilities; zoom-out (Stage 8): Custom auth blocks migration, couples schema/session/middleware, dual validation paths | Custom auth (bcrypt, session tokens, middleware, Server Actions, rate limiting, CSRF) reinvents Auth.js which supports Cloudflare Workers, D1 adapter, sessions, CSRF, rate limiting, email providers. |
| B-03 | **Resolve dual authentication paths**: Spec documents only API routes (`/api/auth/*`); codebase also has Server Actions (`src/server/actions/auth/*.ts`) for identical functionality | comprehension: Auth flow only documents API routes; zoom-out (Stage 8): Dual mutation paths exist, doubling attack surface and validation logic; zoom-out (Stage 5): Premature detail in auth flow pseudocode | Spec describes architecture that contradicts codebase. Must pick Server Actions OR API routes; delete the other from spec and code. |
| B-04 | **Implement rate limiting with Cloudflare KV/Durable Objects** (not in-memory) | comprehension: NFR-2.3 specifies rate limiting but threat model says TODO; inventive-catalyst: Rate limiting storage undecided; zoom-out (Stage 5): In-memory Map + setInterval broken on Workers; zoom-out (Stage 8): Provides false security | In-memory rate limiter fundamentally incompatible with Cloudflare Workers ephemeral isolates. Each isolate gets own counter → N× effective limit. |
| B-05 | **Define search implementation approach** (FTS5, Vectorize, LIKE, external) — affects schema and indexes | comprehension: Search feature listed with zero implementation detail (N-09); zoom-out (Stage 8): On D1/SQLite this is a schema and index decision, not TBD | "Search (title + content)" in FR-2.3 is unactionable without implementation approach. Affects database schema, indexes, and query performance. |
| B-06 | **Define audit log structure**: action vocabulary (enum), target_types, details JSON schema, retention policy, API filter params | comprehension: Audit log table has action/target_type/target_id/details but no definitions (N-10); zoom-out (Stage 8): Admin panel (FR-3.6) and API cannot be implemented from current spec | Schema exists but is semantically undefined. Admin audit log view and API contract depend on this vocabulary. |

---

### 🟡 MAJOR

| ID | Consolidated Action Item | Source Findings (Reviewer: Scope) | Rationale |
|----|--------------------------|-----------------------------------|-----------|
| M-01 | **Document Alternatives Considered** for key architectural decisions: auth (NextAuth vs custom), database (D1 vs Postgres/Turso), ORM (Drizzle vs Prisma), editor (Tiptap vs Lexical), deployment (Cloudflare vs Vercel), state management (Server Actions vs tRPC) | design: Alternatives Rule violation; structural: Missing Alternatives Considered header; inventive-catalyst: Custom auth as root cause of 6+ vulnerabilities | Single-path proposals without documented rejection rationale fail the Feature Specification Standard. |
| M-02 | **Add comprehensive Risks & Mitigations table** covering: D1 scalability limits (10GB, single-region), custom auth risks, XSS from rich text, session token storage, admin panel exposure, AI endpoint cost/abuse, OpenNext adapter maturity | design: Only security threat model present; inventive-catalyst: 5 Major false compromises (single DB, bespoke auth, deferred injection fix, coupled admin/audit, post-launch email verification); zoom-out (Stage 8): Missing scalability, complexity, operational, cost, data integrity risks | Standard requires explicit failure modes, security implications, scalability limits, and mitigations beyond security threats. |
| M-03 | **Add Problem Statement** articulating user/business pain point, why this architecture, success criteria | design: System Context describes solution not problem; structural: Missing Problem Statement section; zoom-out (Stage 8): No measurable outcomes, no explicit non-goals | A fresh engineer cannot understand *why* this app exists or what pain it solves without business context. |
| M-04 | **Add Goals & Non-Goals** with explicit scope boundaries (e.g., real-time collaboration, offline sync, mobile apps, SSO/SAML, file attachments are non-goals) | design: FRs/NFRs don't separate goals from non-goals; structural: Missing Goals & Non-Goals header; zoom-out (Stage 8): Open Questions hints at non-goals but frames as future work | Without explicit non-goals, feature creep is inevitable. Open Questions (email verification, password reset, file uploads) should be declared non-goals for MVP. |
| M-05 | **Add Proposed Architecture section** with component diagram, data flows (login, note save, admin user delete), edge runtime constraints, middleware/auth boundaries, D1 connection lifecycle, Tiptap → JSON → hydration flow | design: Architecture described only via implementation artifacts; structural: Missing Proposed Architecture header; zoom-out (Stage 8): No component diagram, no data flow, no integration map | Current "architecture" is deployment topology + config files. Missing: request/response flows, component boundaries, edge constraints, error/observability boundaries. |
| M-06 | **Resolve security TODOs with implementation decisions**: Rate limiting (KV vs Upstash), CSP headers (nonce-based policy), CSRF for fetch (double-submit cookie), Audit log hash chains (implement or defer with rationale) | comprehension: 4 threat model mitigations marked TODO contradict NFRs; inventive-catalyst: Multiple critical security mitigations marked TODO; zoom-out (Stage 8): Production blockers with no resolution strategy | NFR-2.3/2.4 require rate limiting and CSP but threat model says TODO. These are not minor — they are production blockers. Must decide and document. |
| M-07 | **Strip implementation weeds from SPEC.md**: Move Drizzle schema, Wrangler config, OpenNext config, build steps, exact cookie values, TS interfaces, auth flow pseudocode to IMPLEMENTATION_PLAN.md / config files | zoom-out (Stage 5): 50 lines Drizzle schema, 18 lines wrangler.toml, 9 lines OpenNext config, 9 lines auth pseudocode; zoom-out (Stage 8): Severe altitude control violations — design doc reads as implementation spec | High-level sections must focus on architecture, interfaces, data flows — not code-level details. Changes to cookie Max-Age or compatibility_date should not require design review. |
| M-08 | **Fix naming inconsistency**: Update SPEC.md from "NoteApp" to "secure-note" throughout (wrangler name, app references, System Context) | zoom-out (Stage 5): Git commit dd9e0ed renamed app to "secure-note"; SPEC.md still uses "NoteApp"; comprehension: Name inconsistency across doc, Wrangler config, git history | Fresh reader cannot determine which name is current. Causes confusion about project identity and provisioning. |
| M-09 | **Explain D1 database_id provenance** in Wrangler config or remove literal UUID | comprehension: Hardcoded UUID with no explanation of where it comes from, whether environment-specific, how new developer obtains their own | Assumes prior knowledge of Cloudflare D1 provisioning. Blocks onboarding. |
| M-10 | **Document OpenNext/R2 incremental cache purpose** and cache invalidation strategy | comprehension: r2IncrementalCache imported without explanation of what it is, why R2, what it achieves; inventive-catalyst: No cache invalidation strategy for note updates | Reader unfamiliar with OpenNext internals cannot understand this section. Cache behavior must be explicit and invertible. |
| M-11 | **Reconcile "multi-tenant" claim with single-tenant schema**: Add tenant/organization model or rename to single-tenant | comprehension: System Context says "multi-tenant" but schema shows only users table with role enum, no tenant_id, no RLS | Fresh reader cannot reconcile "multi-tenant" with schema. Either implement tenancy or correct the claim. |
| M-12 | **Normalize tags column**: Replace JSON string in TEXT with note_tags junction table (note_id, tag) with composite index | inventive-catalyst: Tags as JSON string prevents efficient tag queries, requires migration later; zoom-out (Stage 5): Denormalized data, prevents efficient tag querying | YAGNI trade-off acceptable for 10k users but flagged for future. Zero cost to normalize now; high cost to migrate later. |
| M-13 | **Define explicit projection schemas for admin responses** (Zod) separating internal models from API contracts | inventive-catalyst: Admin user listing returns AdminUser[] but no projection control — always returns all columns including passwordHash | Latent data leakage risk. Use Drizzle select() with explicit columns. Maintains separate type definitions for API vs internal models. |
| M-14 | **Address CPU budget allocation**: bcrypt cost 12 + SHA-256 + D1 round-trip within 10ms Workers limit is aggressive — document adaptive strategy or offload to service binding | inventive-catalyst: No latency budget allocation shown; zoom-out (Stage 8): 10ms CPU constraint drives premature architectural decisions | Platform constraint must be addressed through declared adaptive patterns, not wishful thinking. |
| M-15 | **Define graceful degradation for D1 unavailability** with explicit mechanism (read-only mode, KV cache, client-side mutation queue) | comprehension: NFR-3.3 states "graceful degradation" without definition; inventive-catalyst: Workers have no local state; D1 unavailability = total write unavailability | Requirement is unactionable without architectural mechanism. Convert to explicit user-facing mode with stale-while-revalidate. |

---

### 🟢 NIT

| ID | Consolidated Action Item | Source Findings (Reviewer: Scope) | Rationale |
|----|--------------------------|-----------------------------------|-----------|
| N-01 | **Remove emoji duplication in Security table**: "🔴 Critical" + "🔴 Open" → "Critical, Open" | style: Emoji duplicates text | Pick one representation. |
| N-02 | **Fix CI/CD step numbering**: Two steps numbered "3." | comprehension: Duplicate numbering suggests unproofread document | Basic formatting consistency. |
| N-03 | **Document compatibility_date significance** in Wrangler config | comprehension: Future date (2026-11-13) with no explanation of what it controls or why chosen | Reader cannot understand purpose of this configuration value. |
| N-04 | **Add evaluation criteria to Open Questions** (cost, latency, DX, existing contracts) for vendor decisions | comprehension: Questions name providers (Resend, SendGrid, Upstash, R2/S3) without decision criteria | Reader cannot assess trade-offs between options. |
| N-05 | **Clarify Tiptap content storage format** (HTML? JSON? Markdown?) and sanitization approach (DOMPurify? CSP?) | comprehension: Content column type unspecified, XSS prevention undocumented | Security and interoperability concern. |
| N-06 | **Standardize task identifier scheme** for future work (e.g., FEAT-01, SEC-01) | style: Inconsistent IDs (SAST IDs, free-form) | Consistency aids tracking and prioritization. |
| N-07 | **Fix heading consistency**: "Polish & Production" → "Production Readiness" | style: Vague heading | Minor clarity improvement. |
| N-08 | **Drop "via" filler prepositions**: "Rich text editing via Tiptap" → "Tiptap rich text editor" | style: Filler phrasing | Tighten technical writing. |
| N-09 | **Match enumeration specificity**: Admin Panel "Dashboard statistics" should enumerate metrics like Notes Management specifies "default 20, max 100" | style: Inconsistent specificity signals gaps | Consistency signals thorough design. |
| N-10 | **Document "Remember me" session extension rationale** or simplify to single configurable TTL | zoom-out (Stage 8): Two session TTLs adds logic; single TTL is simpler | YAGNI — arbitrary complexity for MVP. |

---

## Prioritized Findings Summary

### 🔴 Blockers (6)
1. **B-01** — Missing mandatory Feature Spec sections (Problem Statement, Goals, Alternatives, Risks)
2. **B-02** — Custom authentication reinvents Auth.js; root cause of 6+ vulnerabilities
3. **B-03** — Dual auth paths (API routes + Server Actions) — spec describes architecture not in code
4. **B-04** — In-memory rate limiter fundamentally broken on Cloudflare Workers
5. **B-05** — Search implementation approach undefined — affects schema and indexes
6. **B-06** — Audit log structure undefined — admin panel and API cannot be implemented

### 🟡 Major (15)
1. **M-01** — No Alternatives Considered for any architectural decision
2. **M-02** — No comprehensive Risks & Mitigations table (only security threats)
3. **M-03** — No Problem Statement (business motivation missing)
4. **M-04** — No Goals & Non-Goals (scope boundaries missing)
5. **M-05** — No Proposed Architecture section (component diagram, data flows)
6. **M-06** — Security TODOs unresolved (rate limiting, CSP, CSRF, hash chains)
7. **M-07** — Implementation weeds in SPEC.md (Drizzle schema, Wrangler, OpenNext, build steps, TS types)
8. **M-08** — Naming inconsistency: "NoteApp" vs "secure-note"
9. **M-09** — D1 database_id hardcoded without explanation
10. **M-10** — OpenNext/R2 incremental cache undocumented
11. **M-11** — "Multi-tenant" claim contradicts single-tenant schema
12. **M-12** — Tags denormalized as JSON string — will require migration
13. **M-13** — Admin responses lack projection control — latent passwordHash leakage
14. **M-14** — CPU budget unallocated for bcrypt + SHA-256 + D1 in 10ms
15. **M-15** — Graceful degradation undefined for D1 unavailability

### 🟢 Nits (10)
1. **N-01** — Emoji duplication in Security table
2. **N-02** — CI/CD step numbering duplicate
3. **N-03** — compatibility_date unexplained
4. **N-04** — Open Questions lack evaluation criteria
5. **N-05** — Tiptap content format & sanitization unspecified
6. **N-06** — Task ID scheme inconsistency
7. **N-07** — Heading consistency
8. **N-08** — "Via" filler prepositions
9. **N-09** — Admin Panel stats specificity mismatch
10. **N-10** — "Remember me" dual TTL complexity

---

## Consolidated Recommendations

### Immediate (Before Spec Approval)
1. **Rewrite SPEC.md Feature Specification** to include all 5 mandatory sections per Feature Specification Standard: Problem Statement, Goals & Non-Goals, Proposed Architecture, Alternatives Considered, Risks & Mitigations
2. **Decide authentication strategy**: Adopt Auth.js (eliminates B-02, B-03, B-04, M-06, M-12, M-13) or fully justify custom auth with documented risk acceptance in Risks & Mitigations
3. **Resolve dual auth paths**: Pick Server Actions OR API routes; remove the other from spec and codebase
4. **Implement rate limiting with Cloudflare KV** (not in-memory) — document in spec
5. **Define search implementation** (FTS5 on D1 recommended for MVP) and audit log vocabulary (enum actions, target_types, details schema)

### Before Implementation
6. **Strip weeds** from SPEC.md — move Drizzle schema, Wrangler config, OpenNext config, build steps, cookie values, TS interfaces, auth pseudocode to `IMPLEMENTATION_PLAN.md`, `DEPLOYMENT.md`, and config files
7. **Fix naming**: Update all "NoteApp" references to "secure-note"
8. **Add architectural diagrams**: Component layout, login/note-save/admin-delete data flows, Cloudflare service integration map
9. **Document CPU budget allocation** for auth operations within 10ms Workers limit
10. **Define graceful degradation** for D1 unavailability with explicit mechanism

### Architectural Decisions (Resolve False Compromises)
11. **Normalize tags** to junction table now (zero cost now, high cost later)
12. **Move sessions to Cloudflare KV** with native TTL (survives isolate churn, no cleanup cron)
13. **Move audit logs to Cloudflare Logs/R2** (managed immutable logs vs custom hash chains)
14. **Drop Tiptap for MVP** — use Markdown + `marked` + DOMPurify or plain text
15. **Collapse 4 organization dimensions → 1** (tags OR categories OR folders, not all + pin + archive)
16. **Delete admin panel from MVP** — admin actions via direct DB/CLI; build UI when user count justifies it
17. **Declare email verification, password reset, file uploads, multi-region as Non-Goals** for MVP

---

## Files Referenced in Findings

- `/home/vip/.dsh/profiles/web/dsh-ws/SPEC.md` (target)
- `/home/vip/.dsh/profiles/web/dsh-ws/README.md` (project root documentation)
- `/home/vip/.claude/plugins/cache/egm/egm/0.1.1/resources/document_standards/zoom-out-standard.md` (standard)
- `/home/vip/.claude/plugins/cache/egm/egm/0.1.1/resources/document_standards/feature-spec-standard.md` (standard)

---

## Reviewer Coverage Note

All 7 requested reviewers completed successfully across 4 stages (Stage 5: 2 reviewers, Stage 6: 1 reviewer, Stage 7: 3 reviewers, Stage 8: 1 reviewer). The review covers the full SPEC.md document (lines 1-304) against both the zoom-out-standard.md (Stages 5, 8) and feature-spec-standard.md (Stages 6, 7). No reviewer failures or timeouts occurred in the final results.