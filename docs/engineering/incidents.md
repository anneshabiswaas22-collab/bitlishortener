# Engineering Incident Response & Postmortem Playbook

## 1. Severity Classification

| Severity             | Definition                                                                    | Response SLA         | Examples                                                                       |
| -------------------- | ----------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------ |
| **SEV-1 (Critical)** | Production outage, cross-tenant data leak, auth bypass, or data loss          | Immediate (< 15 min) | Spoofed tenant header accepted, redirect edge down, ledger corruption          |
| **SEV-2 (High)**     | Degraded SLA (> 5% error rate or P95 breach > 2x), broken billing/attribution | < 1 hour             | Circuit breaker stuck open, SSL auto-cert renewal failing, 429 false positives |
| **SEV-3 (Medium)**   | Single-feature regression with workaround, non-critical UI failure            | < 1 business day     | Dashboard filter bug, delayed webhook retry                                    |
| **SEV-4 (Low)**      | Cosmetic UI issue, documentation drift                                        | Next sprint          | Typo, non-blocking warning                                                     |

## 2. Immediate Containment Checklist

1. **Fail Closed First**: If an auth, RBAC, or tenant-isolation defect is detected, immediately deny affected routes (`401`/`403`) rather than falling back to permissive defaults.
2. **Preserve Forensic Evidence**: Snapshot `git rev-parse HEAD`, active Prisma migrations, immutable audit/commission ledger rows, and structured error logs before applying a hotfix.
3. **Verify Root Cause with a Failing Regression Test**: Every SEV-1/SEV-2 fix MUST include a negative regression test that fails before the fix and passes after the fix.

## 3. Mandatory Postmortem Sections

Every SEV-1 or SEV-2 incident MUST record:

- Timeline (detection, mitigation, resolution in UTC)
- Root cause & contributing control gap
- Blast radius (affected tenants, links, or ledger entries)
- Permanent prevention item added to `scripts/ci/verify-pr-evidence.mjs` or `docs/engineering/controls.md`
