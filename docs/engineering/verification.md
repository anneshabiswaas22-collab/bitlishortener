# Engineering Verification Standards

Every change in `bitlishortener` MUST pass all local and CI verification gates before merge. No shortcut, partial stub, or unverified claim is permitted.

## 1. Mandatory 4-Layer Production Standard

Every feature or issue fix MUST satisfy all four layers at 100% completion:

1. **Layer 1 — Real Persistence & Migrations**

   - Normalized Prisma models under `apps/web/prisma/schema/`.
   - Idempotent SQL migration under `apps/web/prisma/migrations/` using `CREATE TABLE IF NOT EXISTS` and composite `tenant_id` indexes.
   - Live Prisma repository classes calling `prisma.<model>` directly. Volatile in-memory `Map`/`Array` adapters are **strictly forbidden** inside production API routes.

2. **Layer 2 — Complete Domain, Security & Resilience Logic**

   - Real `node:crypto` primitives only (`SHA-256`, `HMAC-SHA256`, `AES-256-GCM`, `timingSafeEqual`). Toy hashes (FNV-1a, MD5, SHA-1) are **strictly forbidden**.
   - Strict tenant scoping on every query, mutation, cache key, and event envelope.
   - Per-tenant sliding-window circuit breakers, adaptive token-bucket rate limiters (`429`), `Idempotency-Key` deduplication, optimistic locking (`expectedVersion` -> `409`), and immutable audit/ledger records.

3. **Layer 3 — Fail-Closed Auth & Dedicated Validated REST Routes**

   - Every route MUST authenticate via `apps/web/lib/auth/fail-closed-guard.ts` wired to real `prisma.restrictedToken` / `prisma.token` / `prisma.projectUsers` / verified session cookies and validated environment secrets.
   - Spoofable identity/role headers (`x-tenant-id`, `x-actor-id`, `x-actor-roles`, `x-actor-permissions`) are **strictly forbidden** and MUST trigger `401 Unauthorized` when supplied without verified credentials.
   - Every feature MUST expose its own dedicated Zod-validated REST route plus any roadmap slug alias route. Multiplexing unrelated features into a single endpoint is forbidden.

4. **Layer 4 — Mounted Interactive UI & Positive/Negative Test Proof**
   - Every feature batch MUST mount an interactive CRUD page inside `apps/web/app/app.dub.co/(dashboard)/[slug]/` wired via authenticated `fetch()` with loading, empty, error, and success states.
   - Positive AND negative tests (missing auth `401`, cross-tenant `403`, bad payload `400`, version conflict `409`, rate limit `429`, spoofed headers `401`) MUST pass with `0` failures and `0` skips, emitting a JSON test report validated by `scripts/ci/verify-pr-evidence.mjs`.

## 2. Local Verification Commands

```bash
# 1. Formatting check
npx prettier --check <changed-files>

# 2. Strict TypeScript typecheck (0 errors)
npx tsc --noEmit -p apps/web/tsconfig.json

# 3. Run test suite with JSON evidence report
npx vitest run --reporter=json --outputFile=artifacts/test-report.json

# 4. Run fail-closed PR evidence & diff gate
node scripts/ci/verify-pr-evidence.mjs \
  --test-report artifacts/test-report.json \
  --diff-base origin/main
```

## 3. Forbidden Patterns (Hard CI Failures)

- `it.skip`, `test.skip`, `describe.skip`, `it.only`, `test.only`
- `continue-on-error: true` in any workflow
- `TODO` or `FIXME` left in production or test diffs
- Spoofable identity headers (`x-tenant-id`, `x-actor-id`, `x-actor-roles`, `x-actor-permissions`)
- Non-cryptographic hashes (FNV-1a, `0x811c9dc5`, `createHash("md5")`)
- `Closes #<master-tracker>` or `Fixes #<master-tracker>` on roadmap tracker issues (`#1`, `#19`, `#20`)
