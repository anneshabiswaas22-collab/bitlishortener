# Contributing to bitlishortener

## Branching & Commits

- Branch off `main` using descriptive names:
  - Foundation / CI: `chore/<topic>`
  - Feature batches: `prod/batch-<N>-<feature-range>`
  - Bug fixes: `fix/<issue-or-topic>`
- Reference roadmap tracker issues with `Part of #<tracker> (<IDs>)`. Never use `Closes` or `Fixes` on master tracker issues (`#1`, `#19`, `#20`).

## Required Pre-PR Verification

Before opening or updating a PR, run all four gates locally and attach the JSON test report summary in the PR body:

1. Prettier formatting check (`0` diffs)
2. Strict TypeScript check (`0` errors)
3. Full Vitest positive & negative test suite (`0` failures, `0` skips, JSON report generated)
4. `node scripts/ci/verify-pr-evidence.mjs --test-report <path> --diff-base origin/main` (`PASSED`)

See `docs/engineering/verification.md` and `docs/engineering/controls.md` for complete requirements.
