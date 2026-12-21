export type Batch6FeatureKey =
  | "r29-f26"
  | "r29-f27"
  | "r29-f28"
  | "r29-f29"
  | "r29-f30";

export type F26EmailDirection = "outbound" | "inbound";

export type F27SsoProtocol = "oidc" | "saml";

export type F27MappedRole = "owner" | "member" | "viewer";

export type F28EntityType =
  | "concept"
  | "link"
  | "domain"
  | "campaign"
  | "partner";

export type F29VoiceCodec = "opus" | "pcm" | "pcm_s16le";

export const ENTERPRISE_INTELLIGENCE_ENDPOINTS: Readonly<
  Record<Batch6FeatureKey, string>
> = {
  "r29-f26": "/api/v2/bitlishortener/r25-branded-email-edge-inbound-reply-pipe",
  "r29-f27": "/api/v2/bitlishortener/sso-saml-oidc-scim-immutable-audit-log",
  "r29-f28": "/api/v2/bitlishortener/r42-lightrag-multi-hop-context-enrichment",
  "r29-f29":
    "/api/v2/bitlishortener/r02-multilingual-tts-r10-voice-command-mode",
  "r29-f30": "/api/v2/bitlishortener/r34-neural-ocr-r43-attachment-ingestion",
};

export interface F26CreateInput {
  workspaceId: string;
  messageKey: string;
  senderDomain: string;
  dkimSelector?: string;
  direction: F26EmailDirection | string;
  subject: string;
  recipient: string;
}

export interface F26CreatePayload {
  workspaceId: string;
  messageKey: string;
  senderDomain: string;
  dkimSelector: string;
  direction: F26EmailDirection;
  subject: string;
  recipient: string;
}

export interface F27CreateInput {
  workspaceId: string;
  connectionKey: string;
  protocol: F27SsoProtocol | string;
  scimGroupId: string;
  mappedRole: F27MappedRole | string;
  issuerUrl: string;
}

export interface F27CreatePayload {
  workspaceId: string;
  connectionKey: string;
  protocol: F27SsoProtocol;
  scimGroupId: string;
  mappedRole: F27MappedRole;
  issuerUrl: string;
}

export interface F28CreateInput {
  workspaceId: string;
  entityKey: string;
  entityType: F28EntityType | string;
  hopDepth: number | string;
  label: string;
  relatedKeys: ReadonlyArray<string> | string;
}

export interface F28CreatePayload {
  workspaceId: string;
  entityKey: string;
  entityType: F28EntityType;
  hopDepth: number;
  label: string;
  relatedKeys: string[];
}

export interface F29CreateInput {
  workspaceId: string;
  sessionKey: string;
  locale?: string;
  codec: F29VoiceCodec | string;
  vadEnabled: boolean;
  promptText: string;
  text?: string;
}

export interface F29CreatePayload {
  workspaceId: string;
  sessionKey: string;
  locale: string;
  codec: F29VoiceCodec;
  vadEnabled: boolean;
  promptText: string;
  text?: string;
}

export interface F30CreateInput {
  workspaceId: string;
  jobKey: string;
  pageCount: number | string;
  confidenceScore: number | string;
  hasComplexTables: boolean;
  sourceFileName: string;
}

export interface F30CreatePayload {
  workspaceId: string;
  jobKey: string;
  pageCount: number;
  confidenceScore: number;
  hasComplexTables: boolean;
  sourceFileName: string;
}

export interface EnterpriseIntelligencePatchPayload {
  id: string;
  expectedVersion: number;
  status: "active" | "paused";
  workspaceId?: string;
}

function parseBoundedInteger(
  value: number | string,
  fallback: number,
  minimum: number,
  maximum?: number,
): number {
  const numeric = typeof value === "number" ? value : Number(value.trim());
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  const rounded = Math.trunc(numeric);
  if (rounded < minimum) {
    return minimum;
  }
  if (maximum !== undefined && rounded > maximum) {
    return maximum;
  }
  return rounded;
}

function parseBoundedFloat(
  value: number | string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const numeric = typeof value === "number" ? value : Number(value.trim());
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  if (numeric < minimum) {
    return minimum;
  }
  if (numeric > maximum) {
    return maximum;
  }
  return Number(numeric.toFixed(4));
}

function normalizeEmailDirection(value: string): F26EmailDirection {
  return value.trim().toLowerCase() === "inbound" ? "inbound" : "outbound";
}

function normalizeSsoProtocol(value: string): F27SsoProtocol {
  return value.trim().toLowerCase() === "saml" ? "saml" : "oidc";
}

function normalizeMappedRole(value: string): F27MappedRole {
  const normalized = value.trim().toLowerCase();
  if (normalized === "owner" || normalized === "viewer") {
    return normalized;
  }
  return "member";
}

function normalizeEntityType(value: string): F28EntityType {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "link" ||
    normalized === "domain" ||
    normalized === "campaign" ||
    normalized === "partner"
  ) {
    return normalized;
  }
  return "concept";
}

function normalizeVoiceCodec(value: string): F29VoiceCodec {
  return value.trim().toLowerCase() === "pcm" ? "pcm" : "opus";
}

function parseRelatedKeys(value: ReadonlyArray<string> | string): string[] {
  if (typeof value === "string") {
    return value
      .split(",")
      .map((item: string) => item.trim())
      .filter((item: string) => item.length > 0);
  }
  return value.map((item) => item.trim()).filter((item) => item.length > 0);
}

export function buildF26CreatePayload(input: F26CreateInput): F26CreatePayload {
  const selector = input.dkimSelector ? input.dkimSelector.trim() : "";
  return {
    workspaceId: input.workspaceId.trim(),
    messageKey: input.messageKey.trim(),
    senderDomain: input.senderDomain.trim(),
    dkimSelector: selector.length > 0 ? selector : "s1",
    direction: normalizeEmailDirection(input.direction),
    subject: input.subject.trim(),
    recipient: input.recipient.trim(),
  };
}

export function buildF27CreatePayload(input: F27CreateInput): F27CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    connectionKey: input.connectionKey.trim(),
    protocol: normalizeSsoProtocol(input.protocol),
    scimGroupId: input.scimGroupId.trim(),
    mappedRole: normalizeMappedRole(input.mappedRole),
    issuerUrl: input.issuerUrl.trim(),
  };
}

export function buildF28CreatePayload(input: F28CreateInput): F28CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    entityKey: input.entityKey.trim(),
    entityType: normalizeEntityType(input.entityType),
    hopDepth: parseBoundedInteger(input.hopDepth, 1, 1, 4),
    label: input.label.trim(),
    relatedKeys: parseRelatedKeys(input.relatedKeys),
  };
}

export function buildF29CreatePayload(input: F29CreateInput): F29CreatePayload {
  const locale = input.locale ? input.locale.trim() : "";
  return {
    workspaceId: input.workspaceId.trim(),
    sessionKey: input.sessionKey.trim(),
    locale: locale.length > 0 ? locale : "en-US",
    codec:
      normalizeVoiceCodec(input.codec) === "pcm"
        ? "pcm_s16le"
        : normalizeVoiceCodec(input.codec),
    vadEnabled: Boolean(input.vadEnabled),
    promptText: input.promptText.trim(),
    text: input.promptText.trim(),
  };
}

export function buildF30CreatePayload(input: F30CreateInput): F30CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    jobKey: input.jobKey.trim(),
    pageCount: parseBoundedInteger(input.pageCount, 1, 1),
    confidenceScore: parseBoundedFloat(input.confidenceScore, 0.95, 0, 1),
    hasComplexTables: Boolean(input.hasComplexTables),
    sourceFileName: input.sourceFileName.trim(),
  };
}

export function getEnterpriseIntelligenceNextToggleStatus(
  currentStatus: string,
): "active" | "paused" {
  const normalized = currentStatus.trim().toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "enforcing" ||
    normalized === "published" ||
    normalized === "synced" ||
    normalized === "completed";

  return isCurrentlyActive ? "paused" : "active";
}

export function buildEnterpriseIntelligencePatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): EnterpriseIntelligencePatchPayload {
  const payload: EnterpriseIntelligencePatchPayload = {
    id,
    expectedVersion,
    status,
  };
  if (workspaceId && workspaceId.trim().length > 0) {
    payload.workspaceId = workspaceId.trim();
  }
  return payload;
}
