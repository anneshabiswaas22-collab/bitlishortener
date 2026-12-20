import { describe, expect, it } from "vitest";
import {
  validateDiffText,
  validatePrBody,
  validateTestReport,
} from "./verify-pr-evidence.mjs";

const VALID_PR_BODY = `## Summary
Implements Batch 1 features at 100% 4-layer production depth.

## Scope & Linked Issues
- Issue(s): Part of #19 (R29-F01, R29-F02, R29-F03, R29-F04, R29-F05)

## 4-Layer Production Checklist
- [x] Layer 1: Prisma schema models, idempotent SQL migration, live Prisma repositories
- [x] Layer 2: Real node:crypto primitives, tenant isolation, circuit breakers, rate limits
- [x] Layer 3: Fail-closed auth guard wired to Prisma tokens/memberships
- [x] Layer 4: Mounted interactive CRUD UI wired via authenticated fetch()

## Positive & Negative Test Evidence
- Positive test proof: CRUD, DAG validation, SSE streaming, attribution, and commission ledger verified.
- Negative test proof: Verified 401 on missing/spoofed headers, 403 cross-tenant, 409 conflict, 429 rate limit.
- JSON Test Report status: PASSED (0 failed, 0 skipped)

## Verification Commands Executed
- [x] Prettier format check passed
- [x] Strict TypeScript tsc --noEmit passed (0 errors)
- [x] Vitest suite passed with JSON report
- [x] node scripts/ci/verify-pr-evidence.mjs passed
`;

describe("verify-pr-evidence", () => {
  it("accepts a complete PR body with Part of #19 and negative proof", () => {
    expect(validatePrBody(VALID_PR_BODY)).toEqual([]);
  });

  it("rejects auto-close keywords targeting master trackers (#1, #19, #20)", () => {
    const bad = VALID_PR_BODY.replace("Part of #19", "Closes #19");
    const errors = validatePrBody(bad);
    expect(errors.some((e) => e.includes("master tracker #19"))).toBe(true);
  });

  it("rejects unchecked checklist items and missing negative proof", () => {
    const bad = VALID_PR_BODY.replace("- [x] Layer 1", "- [ ] Layer 1").replace(
      /Negative test proof:.*/i,
      "Negative test proof:",
    );
    const errors = validatePrBody(bad);
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });

  it("accepts a clean passing JSON test report", () => {
    expect(
      validateTestReport({
        success: true,
        numTotalTests: 42,
        numPassedTests: 42,
        numFailedTests: 0,
        numPendingTests: 0,
        numTodoTests: 0,
      }),
    ).toEqual([]);
  });

  it("rejects empty, failing, or skipped JSON test reports", () => {
    expect(
      validateTestReport({
        success: true,
        numTotalTests: 0,
        numPassedTests: 0,
        numFailedTests: 0,
        numPendingTests: 0,
      }).length,
    ).toBeGreaterThan(0);

    expect(
      validateTestReport({
        success: true,
        numTotalTests: 10,
        numPassedTests: 9,
        numFailedTests: 0,
        numPendingTests: 1,
      }).length,
    ).toBeGreaterThan(0);

    expect(
      validateTestReport({
        success: false,
        numTotalTests: 10,
        numPassedTests: 8,
        numFailedTests: 2,
        numPendingTests: 0,
      }).length,
    ).toBeGreaterThan(0);
  });

  it("blocks spoofable headers, FNV-1a/MD5 hashes, skipped tests, and continue-on-error in diffs", () => {
    const badDiff = [
      "+++ b/apps/web/app/api/v2/bitlishortener/sample/route.ts",
      '+const tenantId = req.headers.get("x-tenant-id");',
      '+const roles = req.headers.get("x-actor-roles");',
      '+const digest = crypto.createHash("md5").update(data).digest("hex");',
      "+const fnvSeed = 0x811c9dc5;",
      "+++ b/apps/web/tests/sample.test.ts",
      '+it.skip("skipped test", () => {});',
      "+++ b/.github/workflows/ci.yml",
      "+      continue-on-error: true",
    ].join("\n");

    const errors = validateDiffText(badDiff);
    expect(errors.some((e) => e.includes("spoofable-tenant-id-header"))).toBe(
      true,
    );
    expect(errors.some((e) => e.includes("spoofable-actor-roles-header"))).toBe(
      true,
    );
    expect(errors.some((e) => e.includes("non-crypto-md5"))).toBe(true);
    expect(errors.some((e) => e.includes("non-crypto-fnv1a"))).toBe(true);
    expect(errors.some((e) => e.includes("skipped-test-it"))).toBe(true);
    expect(errors.some((e) => e.includes("continue-on-error"))).toBe(true);
  });
});
