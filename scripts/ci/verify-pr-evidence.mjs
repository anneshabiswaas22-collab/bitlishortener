#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import process from "node:process";

const MASTER_TRACKER_ISSUES = ["1", "19", "20"];

const REQUIRED_PR_SECTIONS = [
  "## Summary",
  "## Scope & Linked Issues",
  "## 4-Layer Production Checklist",
  "## Positive & Negative Test Evidence",
  "## Verification Commands Executed",
];

const FORBIDDEN_ALWAYS_PATTERNS = [
  { name: "skipped-test-it", regex: /\bit\.skip\s*\(/ },
  { name: "skipped-test-fn", regex: /\btest\.skip\s*\(/ },
  { name: "skipped-describe", regex: /\bdescribe\.skip\s*\(/ },
  { name: "focused-test-it", regex: /\bit\.only\s*\(/ },
  { name: "focused-test-fn", regex: /\btest\.only\s*\(/ },
  { name: "continue-on-error", regex: /continue-on-error\s*:\s*true/i },
  { name: "todo-comment", regex: /\/\/\s*TODO\b|\/\*\s*TODO\b/ },
  { name: "fixme-comment", regex: /\/\/\s*FIXME\b|\/\*\s*FIXME\b/ },
];

const FORBIDDEN_PROD_PATTERNS = [
  {
    name: "spoofable-actor-roles-header",
    regex: /["'`](x-actor-roles)["'`]/i,
  },
  {
    name: "spoofable-actor-permissions-header",
    regex: /["'`](x-actor-permissions)["'`]/i,
  },
  {
    name: "spoofable-tenant-id-header",
    regex: /["'`](x-tenant-id)["'`]/i,
  },
  {
    name: "spoofable-actor-id-header",
    regex: /["'`](x-actor-id)["'`]/i,
  },
  {
    name: "non-crypto-fnv1a",
    regex: /0x811c9dc5|2166136261|fnv1a/i,
  },
  {
    name: "non-crypto-md5",
    regex: /createHash\s*\(\s*["'`]md5["'`]\s*\)/i,
  },
];

const SPOOF_HEADER_ALLOWLIST_FILES = new Set([
  "scripts/ci/verify-pr-evidence.mjs",
  "scripts/ci/verify-pr-evidence.test.ts",
  "apps/web/lib/auth/fail-closed-guard.ts",
  "apps/web/tests/auth/fail-closed-guard.test.ts",
]);

export function validatePrBody(prBody) {
  const errors = [];
  if (!prBody || !prBody.trim()) {
    errors.push("PR body is empty.");
    return errors;
  }

  for (const section of REQUIRED_PR_SECTIONS) {
    if (!prBody.includes(section)) {
      errors.push(`Missing required PR section: ${section}`);
    }
  }

  if (/- \[ \]/.test(prBody)) {
    errors.push("Unchecked checklist item(s) found in PR body.");
  }

  for (const tracker of MASTER_TRACKER_ISSUES) {
    const autoCloseRegex = new RegExp(
      `\\b(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\\s+#${tracker}\\b`,
      "i",
    );
    if (autoCloseRegex.test(prBody)) {
      errors.push(
        `Forbidden auto-close keyword targeting master tracker #${tracker}. Use "Part of #${tracker}" instead.`,
      );
    }
  }

  const hasNegativeProof =
    /negative\s+test\s+proof\s*:\s*\S+/i.test(prBody) &&
    /(401|403|409|429|spoof|unauthorized|forbidden)/i.test(prBody);
  if (!hasNegativeProof) {
    errors.push(
      "Missing concrete negative-case test proof (401/403/409/429/spoofed headers) in PR body.",
    );
  }

  return errors;
}

export function validateTestReport(reportData) {
  const errors = [];
  if (!reportData || typeof reportData !== "object") {
    errors.push("Test report JSON is invalid or empty.");
    return errors;
  }

  const numTotalTests = Number(reportData.numTotalTests ?? 0);
  const numPassedTests = Number(reportData.numPassedTests ?? 0);
  const numFailedTests = Number(reportData.numFailedTests ?? 0);
  const numPendingTests = Number(reportData.numPendingTests ?? 0);
  const numTodoTests = Number(reportData.numTodoTests ?? 0);
  const success = reportData.success === true;

  if (!success) {
    errors.push("Test report indicates overall failure (success !== true).");
  }
  if (!Number.isFinite(numTotalTests) || numTotalTests <= 0) {
    errors.push("Test report must contain at least 1 executed test.");
  }
  if (numFailedTests > 0) {
    errors.push(`Test report has ${numFailedTests} failing test(s).`);
  }
  if (numPendingTests > 0 || numTodoTests > 0) {
    errors.push(
      `Test report has skipped/pending/todo test(s): pending=${numPendingTests}, todo=${numTodoTests}.`,
    );
  }
  if (numPassedTests !== numTotalTests) {
    errors.push(
      `Passed test count (${numPassedTests}) does not match total tests (${numTotalTests}).`,
    );
  }

  return errors;
}

export function validateDiffText(diffText) {
  const errors = [];
  if (!diffText) {
    return errors;
  }

  let currentFile = "";
  const lines = diffText.split(/\r?\n/);

  for (const line of lines) {
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice("+++ b/".length).trim();
      continue;
    }

    if (!line.startsWith("+") || line.startsWith("+++")) {
      continue;
    }

    const addedContent = line.slice(1);
    const isDocFile =
      currentFile.endsWith(".md") || currentFile.startsWith("docs/");
    const isValidatorSelf =
      currentFile === "scripts/ci/verify-pr-evidence.mjs" ||
      currentFile === "scripts/ci/verify-pr-evidence.test.ts";

    if (!isDocFile && !isValidatorSelf) {
      for (const rule of FORBIDDEN_ALWAYS_PATTERNS) {
        if (rule.regex.test(addedContent)) {
          errors.push(
            `Forbidden pattern (${rule.name}) added in ${currentFile}: ${addedContent.trim().slice(0, 120)}`,
          );
        }
      }
    }

    const isTestFile =
      currentFile.includes(".test.") ||
      currentFile.includes(".spec.") ||
      currentFile.startsWith("apps/web/tests/");

    if (
      !isDocFile &&
      !isTestFile &&
      !SPOOF_HEADER_ALLOWLIST_FILES.has(currentFile)
    ) {
      for (const rule of FORBIDDEN_PROD_PATTERNS) {
        if (rule.regex.test(addedContent)) {
          errors.push(
            `Forbidden production pattern (${rule.name}) added in ${currentFile}: ${addedContent.trim().slice(0, 120)}`,
          );
        }
      }
    }
  }

  return errors;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--pr-body-file" && argv[i + 1]) {
      args.prBodyFile = argv[i + 1];
      i += 1;
    } else if (token === "--test-report" && argv[i + 1]) {
      args.testReport = argv[i + 1];
      i += 1;
    } else if (token === "--diff-base" && argv[i + 1]) {
      args.diffBase = argv[i + 1];
      i += 1;
    } else if (token === "--diff-file" && argv[i + 1]) {
      args.diffFile = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const errors = [];

  if (args.prBodyFile) {
    if (!existsSync(args.prBodyFile)) {
      errors.push(`PR body file not found: ${args.prBodyFile}`);
    } else {
      const body = readFileSync(args.prBodyFile, "utf8");
      errors.push(...validatePrBody(body));
    }
  }

  if (args.testReport) {
    if (!existsSync(args.testReport)) {
      errors.push(`Test report file not found: ${args.testReport}`);
    } else {
      try {
        const parsed = JSON.parse(readFileSync(args.testReport, "utf8"));
        errors.push(...validateTestReport(parsed));
      } catch (err) {
        errors.push(
          `Failed to parse JSON test report: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  if (args.diffFile) {
    if (!existsSync(args.diffFile)) {
      errors.push(`Diff file not found: ${args.diffFile}`);
    } else {
      errors.push(...validateDiffText(readFileSync(args.diffFile, "utf8")));
    }
  } else if (args.diffBase) {
    try {
      const diff = execFileSync(
        "git",
        ["diff", "--unified=0", `${args.diffBase}...HEAD`],
        { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
      );
      errors.push(...validateDiffText(diff));
    } catch (err) {
      errors.push(
        `Failed to compute git diff against ${args.diffBase}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (errors.length > 0) {
    console.error("VERIFICATION GATE FAILED:");
    for (const error of errors) {
      console.error(` - ${error}`);
    }
    process.exit(1);
  }

  console.log("VERIFICATION GATE PASSED");
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));
if (isDirectRun) {
  main();
}
