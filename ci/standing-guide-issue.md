# Standing Engineering Standards & 4-Layer Production Gate

This repository enforces a strict **100% 4-Layer Production Standard** on every pull request targeting `main`:

1. **Layer 1 (Persistence)**: Normalized Prisma models, idempotent `IF NOT EXISTS` SQL migrations, and live Prisma repository classes (zero in-memory `Map`/`Array` runtime adapters in production routes).
2. **Layer 2 (Domain & Crypto)**: Real `node:crypto` (`SHA-256`, `HMAC-SHA256`, `AES-256-GCM`, `timingSafeEqual`), strict tenant isolation, per-tenant circuit breakers, adaptive rate limiters (`429`), `Idempotency-Key` deduplication, optimistic locking (`409`), and immutable ledgers.
3. **Layer 3 (Fail-Closed Auth & Routes)**: `apps/web/lib/auth/fail-closed-guard.ts` wired to real Prisma token/membership tables + validated env secrets; dedicated Zod-validated REST routes + roadmap slug aliases.
4. **Layer 4 (Mounted UI & Proof)**: Mounted interactive CRUD UI inside `apps/web/app/app.dub.co/(dashboard)/[slug]/` wired via authenticated `fetch()` + positive and negative tests passing with JSON report validated by `scripts/ci/verify-pr-evidence.mjs`.

See `docs/engineering/verification.md`, `docs/engineering/controls.md`, and `AGENTS.md` for full details.
