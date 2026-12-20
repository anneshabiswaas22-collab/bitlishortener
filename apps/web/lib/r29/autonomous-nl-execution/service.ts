import { createHash } from "node:crypto";
import { canonicalJson } from "../shared/resilience";

export type NlIntentCategory =
  | "analytics_query"
  | "link_ops"
  | "partner_payout"
  | "bulk_mutation"
  | "blocked_unsafe";

export interface NlExecutionPlan {
  intentCategory: NlIntentCategory;
  requiresApproval: boolean;
  blocked: boolean;
  reason: string;
  plannedSteps: string[];
  planDigestSha256: string;
}

const UNSAFE_PATTERNS = [
  /\bdrop\s+table\b/i,
  /\bdelete\s+all\s+tenants\b/i,
  /\bexport\s+passwords\b/i,
  /\bbypass\s+auth\b/i,
];

const HIGH_IMPACT_PATTERNS = [
  /\b(delete|purge|revoke|payout|transfer|bulk|refund)\b/i,
];

export function compileNaturalLanguageExecutionPlan(params: {
  tenantId: string;
  instruction: string;
  dryRun?: boolean;
}): NlExecutionPlan {
  const text = params.instruction.trim();

  if (UNSAFE_PATTERNS.some((rx) => rx.test(text))) {
    const planDigestSha256 = createHash("sha256")
      .update(canonicalJson({ tenantId: params.tenantId, text, blocked: true }))
      .digest("hex");
    return {
      intentCategory: "blocked_unsafe",
      requiresApproval: true,
      blocked: true,
      reason: "Instruction violates autonomous execution safety firewall.",
      plannedSteps: [],
      planDigestSha256,
    };
  }

  let intentCategory: NlIntentCategory = "link_ops";
  if (/\b(payout|commission|reconcile|invoice)\b/i.test(text)) {
    intentCategory = "partner_payout";
  } else if (/\b(bulk|all links|batch|migrate)\b/i.test(text)) {
    intentCategory = "bulk_mutation";
  } else if (/\b(report|analytics|clicks|ctr|summary|show)\b/i.test(text)) {
    intentCategory = "analytics_query";
  }

  const highImpact =
    intentCategory === "partner_payout" ||
    intentCategory === "bulk_mutation" ||
    HIGH_IMPACT_PATTERNS.some((rx) => rx.test(text));

  const requiresApproval = highImpact && !params.dryRun;
  const plannedSteps = [
    `Scope execution strictly to tenant ${params.tenantId}.`,
    `Classify intent as ${intentCategory}.`,
    params.dryRun
      ? "Simulate mutations in read-only dry-run mode."
      : requiresApproval
        ? "Hold execution pending explicit human approval."
        : "Execute bounded low-risk operation with immutable audit entry.",
  ];

  const planDigestSha256 = createHash("sha256")
    .update(
      canonicalJson({
        tenantId: params.tenantId,
        intentCategory,
        requiresApproval,
        plannedSteps,
      }),
      "utf8",
    )
    .digest("hex");

  return {
    intentCategory,
    requiresApproval,
    blocked: false,
    reason: requiresApproval
      ? "High-impact operation requires human approval before execution."
      : "Execution plan compiled cleanly.",
    plannedSteps,
    planDigestSha256,
  };
}
