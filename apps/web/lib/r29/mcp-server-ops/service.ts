import { createHmac, timingSafeEqual } from "node:crypto";

export const APPROVED_MCP_SCOPES = [
  "links.read",
  "links.write",
  "utms.validate",
  "partners.read",
  "analytics.read",
] as const;

export type ApprovedMcpScope = (typeof APPROVED_MCP_SCOPES)[number];

export interface McpToolCallEvaluation {
  allowed: boolean;
  httpStatus: 200 | 403 | 429;
  reason: string;
}

export function evaluateMcpToolCall(params: {
  requestedScope: string;
  allowedScopes: readonly string[];
  callsThisMinute: number;
  maxCallsPerMin: number;
  isBulkWrite?: boolean;
}): McpToolCallEvaluation {
  const normalizedAllowed = new Set(
    params.allowedScopes.map((s) => s.trim().toLowerCase()),
  );
  const scope = params.requestedScope.trim().toLowerCase();

  if (!normalizedAllowed.has(scope)) {
    return {
      allowed: false,
      httpStatus: 403,
      reason: `MCP scope "${scope}" is not permitted by this workspace policy.`,
    };
  }

  if (params.isBulkWrite && scope !== "links.write") {
    return {
      allowed: false,
      httpStatus: 403,
      reason: "Bulk writes require explicit links.write scope.",
    };
  }

  if (params.callsThisMinute >= params.maxCallsPerMin) {
    return {
      allowed: false,
      httpStatus: 429,
      reason: `Per-token MCP rate cap reached (${params.maxCallsPerMin}/min).`,
    };
  }

  return {
    allowed: true,
    httpStatus: 200,
    reason: "MCP tool call permitted.",
  };
}

export function signMcpPolicyAttestation(params: {
  tenantId: string;
  toolPolicyKey: string;
  allowedScopes: readonly string[];
  maxCallsPerMin: number;
  signingSecret: string;
}): string {
  const canonical = `r29-f70:${params.tenantId}:${params.toolPolicyKey}:${[...params.allowedScopes].sort().join(",")}:${params.maxCallsPerMin}`;
  return createHmac("sha256", params.signingSecret)
    .update(canonical, "utf8")
    .digest("hex");
}

export function verifyMcpPolicyAttestation(params: {
  signature: string;
  tenantId: string;
  toolPolicyKey: string;
  allowedScopes: readonly string[];
  maxCallsPerMin: number;
  signingSecret: string;
}): boolean {
  if (!params.signature) return false;
  const expected = signMcpPolicyAttestation(params);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(params.signature, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
