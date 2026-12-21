#!/usr/bin/env bash
set -euo pipefail

REPO="${1:-anneshabiswaas22-collab/bitlishortener}"
BODY_FILE="$(cd "$(dirname "$0")" && pwd)/standing-guide-issue.md"

echo "Creating standing engineering guide issue in ${REPO}..."
gh issue create \
  --repo "${REPO}" \
  --title "Standing Engineering Standards & 4-Layer Production Verification Gate" \
  --body-file "${BODY_FILE}"
