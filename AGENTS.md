# AGENTS.md — Standing Engineering Rules for bitlishortener

All automated and human contributors working in this repository MUST follow these non-negotiable rules:

1. **Live GitHub State First**: Before starting any branch or feature batch, check live open issues, open PRs, and `origin/main` so no duplicate or conflicting work is introduced.
2. **Exact 100% 4-Layer Delivery**:
   - **Layer 1**: Real Prisma schema models + idempotent SQL migrations (`IF NOT EXISTS`) + live Prisma repository classes. Zero in-memory `Map`/`Array` runtime adapters in production API routes.
   - **Layer 2**: Real `node:crypto` (SHA-256, HMAC-SHA256, AES-256-GCM, `timingSafeEqual`), tenant isolation, per-tenant circuit breakers, adaptive rate limiting (`429`), idempotency keys, optimistic locking (`409`), and immutable ledgers.
   - **Layer 3**: Fail-closed auth guard (`apps/web/lib/auth/fail-closed-guard.ts`) wired to real Prisma token/membership tables + validated env secrets; dedicated Zod-validated REST routes + roadmap slug aliases.
   - **Layer 4**: Mounted interactive CRUD UI inside `apps/web/app/app.dub.co/(dashboard)/[slug]/` + positive & negative regression tests with JSON report verified by `scripts/ci/verify-pr-evidence.mjs`.
3. **Master Tracker Hygiene**: Never write `Closes #1`, `Fixes #1`, `Closes #19`, `Fixes #19`, `Closes #20`, or `Fixes #20` in commits or PR descriptions. Always use `Part of #<tracker> (<feature-ids>)`.
4. **Zero Shortcuts**: Never commit `it.skip`, `test.skip`, `describe.skip`, `it.only`, `test.only`, `continue-on-error: true`, `TODO`, `FIXME`, spoofable identity headers (`x-tenant-id`, `x-actor-id`, `x-actor-roles`, `x-actor-permissions`), or FNV-1a/MD5 hashes.
5. **Strict TypeScript Compatibility**: `apps/web/tsconfig.json` compiles with `target: "es5"`, `strictNullChecks: true`, and `zod@^4.3.5` (always pass 2 args to `z.record(z.string(), z.unknown())`, avoid ES2022 `#private` fields and `0n` bigints).
