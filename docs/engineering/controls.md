# Security, Auth & Tenant Isolation Controls

## 1. Authentication & Fail-Closed Guard

All API routes under `/api/v2/bitlishortener/*` and `/api/r29/*` MUST authenticate through `apps/web/lib/auth/fail-closed-guard.ts`.

- **Accepted Credentials**:
  1. `Authorization: Bearer <token>` verified via SHA-256 (`node:crypto`) against `prisma.restrictedToken` (scoped to `projectId` + `scopes`) or `prisma.token` + verified `prisma.projectUsers` membership.
  2. Verified NextAuth session cookie resolved via `getSession()` + `prisma.projectUsers` membership check for the requested workspace/tenant.
- **Explicitly Rejected Inputs**:
  - Missing or malformed `Authorization` header with no verified session -> `401 Unauthorized` + `Cache-Control: no-store`.
  - Expired token (`expires <= now`) -> `401 Unauthorized`.
  - Any request supplying spoofable identity/role headers (`x-tenant-id`, `x-actor-id`, `x-actor-roles`, `x-actor-permissions`) -> **immediately rejected with `401 Unauthorized`**.
  - Authenticated principal attempting to access another tenant (`principal.tenantId !== requestedTenantId`) -> `403 Forbidden`.
  - Principal with empty roles or missing required RBAC permission -> `403 Forbidden`.

## 2. Cryptographic Standards

- **Token & Payload Hashing**: `crypto.createHash("sha256")` only.
- **Webhook & Event Signing**: `crypto.createHmac("sha256", validatedSecret)` with `crypto.timingSafeEqual`.
- **Secret-at-Rest Encryption**: `AES-256-GCM` with 96-bit random IV and 128-bit auth tag via `node:crypto`.
- **Signing Secret Validation**: Runtime secrets MUST be loaded from validated environment variables (`BITLISHORTENER_SIGNING_SECRET` / `NEXTAUTH_SECRET`, minimum 32 bytes). Hardcoded fallback secrets are forbidden in production.

## 3. Data Integrity & Concurrency Controls

- **Optimistic Locking**: Mutable records carry an integer `version` column; updates require `expectedVersion` and return `409 Conflict` on mismatch.
- **Idempotency**: Write endpoints honor `Idempotency-Key` scoped to `(tenantId, route, key)` and replay the original result without duplicating side effects.
- **Audit & Commission Ledgers**: Append-only SHA-256 hash-chained records; updates/deletes on ledger rows are prohibited.
