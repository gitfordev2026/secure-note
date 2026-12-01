# secure-note - Deployment Guide

Operational procedures, environment setup, and troubleshooting for deploying to Cloudflare Pages.

---

## Prerequisites

### Accounts & Tools
- **Cloudflare Account**: Free tier sufficient (Workers, Pages, D1, KV, R2)
- **GitHub Account**: For repository hosting and GitHub Actions
- **Local Tools**:
  - Node.js 22+ (LTS)
  - pnpm 11.15.1 (`corepack enable && corepack prepare pnpm@11.15.1 --activate`)
  - Wrangler CLI (`pnpm add -g wrangler`)
  - Git

### Cloudflare Resources to Create
Run these once before first deploy:

```bash
# 1. Login to Cloudflare
wrangler login

# 2. Create D1 database
wrangler d1 create secure-note-db
# Output: database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
# Copy this ID → wrangler.toml

# 3. Create KV namespace for rate limiting
wrangler kv:namespace create RATE_LIMIT
# Output: id = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
# Copy this ID → wrangler.toml

# 4. Create KV namespace for sessions (Phase 6.4)
wrangler kv:namespace create SESSIONS
# Output: id = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
# Copy this ID → wrangler.toml (when ready)

# 5. Create R2 bucket for incremental cache (OpenNext)
wrangler r2 bucket create secure-note-cache
```

---

## Environment Variables

### Required (Production)

| Variable | Description | Source | Example |
|----------|-------------|--------|---------|
| `SESSION_SECRET` | 32+ byte base64 string for session signing | **Cloudflare Pages Secret** | `openssl rand -base64 32` |
| `NEXT_PUBLIC_APP_URL` | Production URL | Cloudflare Pages Env Var | `https://secure-note.pages.dev` |
| `NEXT_PUBLIC_SITE_NAME` | Display name | Cloudflare Pages Env Var | `secure-note` |
| `BOOTSTRAP_TOKEN` | One-time token to create first admin | Cloudflare Pages Secret | `openssl rand -base64 32` |
| `ADMIN_EMAIL` | First admin email | Cloudflare Pages Secret | `admin@example.com` |
| `ADMIN_PASSWORD` | First admin password | Cloudflare Pages Secret | (generate secure password) |
| `ADMIN_NAME` | First admin display name | Cloudflare Pages Secret | `Admin` |

### Wrangler Configuration (`wrangler.toml`)

```toml
name = "secure-note"
compatibility_date = "2026-11-11"
compatibility_flags = ["nodejs_compat"]

# D1 Database
[[d1_databases]]
binding = "DB"
database_name = "secure-note-db"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"  # ← Fill from step 2

# KV Namespace: Rate Limiting
[[kv_namespaces]]
binding = "RATE_LIMIT"
id = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"  # ← Fill from step 3

# KV Namespace: Sessions (Phase 6.4)
# [[kv_namespaces]]
# binding = "SESSIONS"
# id = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"  # ← Fill from step 4

# Environment Variables (non-secret)
[vars]
NEXT_PUBLIC_APP_URL = "https://secure-note.pages.dev"
NEXT_PUBLIC_SITE_NAME = "secure-note"

[build]
command = "pnpm build"
```

### GitHub Actions Secrets

Go to GitHub repo → Settings → Secrets and variables → Actions → New repository secret:

| Secret Name | Value |
|-------------|-------|
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with `Pages:Edit`, `D1:Edit`, `KV:Edit` permissions |
| `CLOUDFLARE_ACCOUNT_ID` | Your Cloudflare account ID (from dashboard URL) |
| `SESSION_SECRET` | Same as production (base64, 32+ bytes) |
| `BOOTSTRAP_TOKEN` | Same as production |
| `ADMIN_EMAIL` | Same as production |
| `ADMIN_PASSWORD` | Same as production |
| `ADMIN_NAME` | Same as production |

---

## Local Development

### First-Time Setup

```bash
# 1. Clone repo
git clone <repo-url>
cd secure-note

# 2. Install dependencies
pnpm install

# 3. Create local .env file (copy from .env.example)
cp .env.example .env
# Edit .env with local values

# 4. Create local D1 database (for development)
wrangler d1 create secure-note-db --local
# Note the local database_id, update .env

# 5. Run migrations locally
wrangler d1 execute secure-note-db --local --file=./src/db/migrations/0001_initial.sql

# 6. Start dev server
pnpm dev
```

### Local Environment (`.env`)

```bash
# Local D1 (uses .wrangler/state/v3/d1/...)
DB=local

# Session secret (generate once)
SESSION_SECRET="your-local-secret-base64-string"

# App URL for local development
NEXT_PUBLIC_APP_URL="http://localhost:3000"
NEXT_PUBLIC_SITE_NAME="secure-note (local)"

# Bootstrap token for first admin creation
BOOTSTRAP_TOKEN="local-bootstrap-token"

# Optional: Admin credentials for local testing
ADMIN_EMAIL="admin@local.test"
ADMIN_PASSWORD="localadmin123"
ADMIN_NAME="Local Admin"
```

### Development Commands

```bash
# Start dev server (Turbopack)
pnpm dev

# Type-check only
pnpm typecheck

# Lint
pnpm lint

# Format
pnpm format

# Run tests
pnpm test

# Build for production (local verification)
pnpm build

# Preview production build locally
pnpm preview
```

---

## Database Migrations

### Creating Migrations

```bash
# 1. Make schema changes in src/db/schema.ts

# 2. Generate migration file
pnpm drizzle-kit generate:sqlite --out=src/db/migrations

# 3. Review generated migration file
cat src/db/migrations/000X_migration_name.sql

# 4. Apply locally for testing
wrangler d1 execute secure-note-db --local --file=./src/db/migrations/000X_migration_name.sql

# 5. Commit migration file
git add src/db/migrations/000X_migration_name.sql
git commit -m "db: add migration for X"
```

### Applying to Production

Migrations run automatically via GitHub Actions on push to `main`:

```yaml
# .github/workflows/deploy.yml
- name: Apply D1 migrations
  run: |
    wrangler d1 execute secure-note-db --remote --file=./src/db/migrations/000X_migration_name.sql
  env:
    CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
    CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

### Manual Migration (Emergency)

```bash
# Apply specific migration to production
wrangler d1 execute secure-note-db --remote --file=./src/db/migrations/000X_migration_name.sql

# Check migration status
wrangler d1 execute secure-note-db --remote --command="SELECT * FROM drizzle_migrations;"
```

---

## Build & Deploy

### Automatic Deploy (GitHub Actions)

Push to `main` branch triggers deploy:

```bash
git push origin main
```

Monitor at: GitHub → Actions → Deploy workflow

### Manual Deploy (Emergency)

```bash
# 1. Build locally
pnpm build

# 2. Deploy to Cloudflare Pages
wrangler pages deploy .next --project-name=secure-note

# 3. Or deploy to preview
wrangler pages deploy .next --project-name=secure-note --branch=preview
```

### Build Verification Checklist

Before deploying, verify locally:

```bash
# 1. TypeScript compiles without errors
pnpm typecheck

# 2. Lint passes
pnpm lint

# 3. Tests pass
pnpm test

# 4. Production build succeeds
pnpm build

# 5. Bundle size check (should be < 1MB for Workers)
ls -lh .next/required-server-files.json  # Check worker script size
```

---

## Post-Deploy Verification

### Smoke Tests

After deploy completes, verify:

1. **Homepage loads**: `https://secure-note.pages.dev` → 200 OK
2. **Signup works**: Create account → redirects to `/dashboard`
3. **Login works**: Sign out → sign in → redirects to `/dashboard`
4. **Notes CRUD**: Create → edit → pin → archive → delete
5. **Admin panel**: Login as admin → `/admin` → list users, promote, disable
6. **Rate limiting**: Exceed 5 login attempts → 429 with retryAfter
7. **Security headers**: Check `curl -I https://secure-note.pages.dev` for CSP, HSTS, etc.

### Health Check Endpoints

```bash
# Basic health
curl https://secure-note.pages.dev/api/health

# Database connectivity
curl https://secure-note.pages.dev/api/health/db

# KV connectivity (rate limiting)
curl https://secure-note.pages.dev/api/health/kv
```

---

## Rollback Procedures

### Cloudflare Pages Rollback

1. Go to Cloudflare Dashboard → Pages → secure-note
2. Click "Deployments" tab
3. Find previous successful deployment
4. Click "..." → "Rollback to this deployment"
5. Confirm

**Time**: ~30 seconds

### D1 Point-in-Time Recovery

1. Go to Cloudflare Dashboard → D1 → secure-note-db
2. Click "Backups" tab
3. Select backup timestamp (7-day retention on free tier)
4. Click "Restore" → creates new database
5. Update `wrangler.toml` `database_id` to new DB
6. Redeploy

**Time**: ~5 minutes

### DNS Rollback

Not needed — uses `*.pages.dev` subdomain managed by Cloudflare.

---

## Troubleshooting

### Build Failures

| Error | Cause | Fix |
|-------|-------|-----|
| `pnpm ERR_PNPM_IGNORED_BUILDS` | esbuild/workerd not allowed | Check `.npmrc` has `allowed-build-scripts=esbuild workerd` |
| `Unknown at rule: @theme` | Tailwind v4 PostCSS plugin missing | Check `postcss.config.mjs` uses `@tailwindcss/postcss` |
| `TypeScript error: SESSION_SECRET` | `requireEnv()` throws | Set `SESSION_SECRET` in Cloudflare Pages Secrets |
| `OpenNext: cloudflare does not exist` | Wrong incrementalCache config | Use `r2IncrementalCache` from `@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache` |
| `D1: database not found` | Wrong database_id in wrangler.toml | Run `wrangler d1 list` and copy correct ID |

### Runtime Errors

| Error | Cause | Fix |
|-------|-------|-----|
| `Middleware: validateSessionEdge failed` | D1 binding not configured | Check `wrangler.toml` has `[[d1_databases]] binding = "DB"` |
| `Rate limit: KV namespace not found` | KV binding missing | Check `wrangler.toml` has `[[kv_namespaces]] binding = "RATE_LIMIT"` |
| `CSP: script-src-attr violation` | Inline scripts without nonce | Add `nonce-{value}` to inline scripts, update CSP in `next.config.ts` |
| `D1: CPU time limit exceeded` | bcrypt + D1 > 10ms | Reduce bcrypt cost to 10, profile with `wrangler tail` |

### Debugging Commands

```bash
# View Workers logs (real-time)
wrangler tail --format=pretty

# View specific deployment logs
wrangler pages deployment tail <deployment-id>

# Check D1 query stats
wrangler d1 execute secure-note-db --remote --command="PRAGMA stats;"

# Check KV namespace
wrangler kv:key list --binding=RATE_LIMIT --namespace-id=<id>

# Test D1 connectivity
wrangler d1 execute secure-note-db --remote --command="SELECT 1;"
```

---

## Monitoring & Alerts

### Cloudflare Dashboard

- **Pages**: Deployments, build logs, preview URLs
- **Workers**: Requests, errors, CPU time, invocations
- **D1**: Queries, rows read/written, storage, latency
- **KV**: Reads, writes, errors, storage
- **R2**: Requests, storage, egress

### Key Metrics to Watch

| Metric | Warning Threshold | Critical Threshold |
|--------|-------------------|-------------------|
| Worker CPU time (p95) | > 8ms | > 10ms (limit) |
| D1 query latency (p95) | > 100ms | > 500ms |
| Error rate | > 1% | > 5% |
| D1 storage | > 8GB | > 9.5GB (10GB limit) |
| KV reads/day | > 80k | > 95k (100k free tier) |

### Recommended Alerts

Set up in Cloudflare Dashboard → Notifications:

1. **Worker Errors > 5% for 5min** → PagerDuty/Slack
2. **D1 Storage > 9GB** → Email
3. **Build Failure** → GitHub Actions email (default)
4. **Deploy Failure** → GitHub Actions email (default)

---

## Security Checklist (Pre-Production)

- [ ] `SESSION_SECRET` is 32+ byte base64, stored as Secret (not Env Var)
- [ ] `BOOTSTRAP_TOKEN` is 32+ byte base64, stored as Secret
- [ ] Admin credentials are strong, stored as Secrets
- [ ] CSP header includes `script-src 'self' 'nonce-{dynamic}'` (no `'unsafe-inline'`)
- [ ] HSTS header present with `max-age=31536000; includeSubDomains; preload`
- [ ] X-Frame-Options: `DENY`
- [ ] Permissions-Policy restricts camera, microphone, geolocation
- [ ] Rate limiting active on all auth endpoints (KV backend)
- [ ] Account lockout active (5 attempts → 15min)
- [ ] CSRF protection on all state-changing routes
- [ ] Error responses sanitized (no stack traces in production)
- [ ] D1 backup enabled (automatic on Cloudflare)
- [ ] Wrangler `compatibility_date` is recent (not future-dated)

---

## Scaling Considerations

### Current Limits (Cloudflare Free Tier)

| Resource | Limit | Notes |
|----------|-------|-------|
| Workers requests/day | 100,000 | Sufficient for ~10k DAU |
| Workers CPU time | 10ms/request | Hard limit |
| D1 storage | 10GB | ~2GB at 10k users × 100 notes |
| D1 rows read/day | 10M | Monitor via dashboard |
| KV reads/day | 100,000 | Rate limiting uses ~1 read/request |
| KV writes/day | 1,000 | Rate limiting writes on limit exceed |
| R2 storage | 10GB | Incremental cache |
| Pages builds/month | 500 | Sufficient for daily deploys |

### When to Upgrade

- **Workers Paid Plan**: > 100k req/day or need > 10ms CPU
- **D1 Paid**: > 10GB storage or > 10M rows read/day
- **KV Paid**: > 100k reads/day or > 1k writes/day
- **R2 Paid**: > 10GB storage or high egress

### Migration Paths (If Leaving Cloudflare)

| Service | Migration Target | Effort |
|---------|------------------|--------|
| D1 (SQLite) | Turso (libSQL), PostgreSQL, MySQL | Low (Drizzle supports all) |
| KV | Upstash Redis, Redis | Low (key-value interface) |
| R2 | AWS S3, GCS, MinIO | Low (S3-compatible API) |
| Pages + Workers | Vercel, Netlify, Fly.io, VPS | Medium (adapter change) |

---

## Support & Escalation

### Documentation
- [Cloudflare Pages Docs](https://developers.cloudflare.com/pages/)
- [Cloudflare Workers Docs](https://developers.cloudflare.com/workers/)
- [D1 Docs](https://developers.cloudflare.com/d1/)
- [KV Docs](https://developers.cloudflare.com/kv/)
- [OpenNext Docs](https://opennext.js.org/)

### Community
- Cloudflare Discord: `#pages`, `#workers`, `#d1`
- Next.js Discord: `#deployment-cloudflare`
- GitHub Issues: Project repo

### Escalation Path
1. Check Cloudflare Status Page
2. Search Cloudflare Community / Discord
3. Open Cloudflare Support Ticket (if on paid plan)
4. GitHub Issue in project repo with logs and reproduction steps