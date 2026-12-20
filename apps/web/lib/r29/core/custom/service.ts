import { z } from "zod";
import {
  authorizeR29Request,
  extractRequestedTenantId,
  getR29Batch1Runtime,
  type R29Batch1Runtime,
} from "../../shared/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
  type F03StateRow,
} from "../../shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  createSseStream,
  encryptSecretAes256Gcm,
  sha256Canonical,
  type CloudEventEnvelope,
} from "../../shared/resilience";

export const F03_FEATURE_CODE = "R29-F03";
export const F03_ROUTE_KEY =
  "bitlishortener.custom-branded-domains-ssl-auto-cert";
export const F03_EVENT_TYPE =
  "com.meridian.r29.custom_branded_domains_ssl_auto_cert.v1";
export const F03_EVENT_SOURCE =
  "/api/v2/bitlishortener/custom-branded-domains-ssl-auto-cert";

export const CERT_STATUSES = [
  "pending_dns",
  "issuing",
  "active",
  "renewing",
  "revoked",
] as const;

export type CertStatus = (typeof CERT_STATUSES)[number];

export const CERT_STATE_TRANSITIONS: Record<CertStatus, readonly CertStatus[]> =
  {
    pending_dns: ["pending_dns", "issuing", "revoked"],
    issuing: ["issuing", "active", "pending_dns", "revoked"],
    active: ["active", "renewing", "revoked"],
    renewing: ["renewing", "active", "revoked"],
    revoked: ["revoked"],
  };

const DEFAULT_CERT_VALIDITY_MS = 90 * 24 * 60 * 60 * 1000;
const RFC1123_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const NUMERIC_TLD_REGEX = /^[0-9]+$/;

export function normalizeHostname(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidRfc1123Hostname(raw: string): boolean {
  const hostname = normalizeHostname(raw);
  if (hostname.length === 0 || hostname.length > 253) {
    return false;
  }
  if (hostname.indexOf("..") !== -1) {
    return false;
  }
  const labels = hostname.split(".");
  if (labels.length < 2) {
    return false;
  }
  for (let i = 0; i < labels.length; i += 1) {
    const label = labels[i];
    if (!label || label.length > 63 || !RFC1123_LABEL_REGEX.test(label)) {
      return false;
    }
  }
  const tld = labels[labels.length - 1];
  if (!tld || tld.length < 2 || NUMERIC_TLD_REGEX.test(tld)) {
    return false;
  }
  return true;
}

export function isCertStatus(value: string): value is CertStatus {
  for (let i = 0; i < CERT_STATUSES.length; i += 1) {
    if (CERT_STATUSES[i] === value) {
      return true;
    }
  }
  return false;
}

export function canTransitionCertStatus(
  from: CertStatus,
  to: CertStatus,
): boolean {
  const allowed = CERT_STATE_TRANSITIONS[from];
  for (let i = 0; i < allowed.length; i += 1) {
    if (allowed[i] === to) {
      return true;
    }
  }
  return false;
}

const rfc1123HostnameSchema = z
  .string()
  .trim()
  .min(3)
  .max(253)
  .transform((value) => normalizeHostname(value))
  .refine((value) => isValidRfc1123Hostname(value), {
    message:
      "Hostname must be a valid RFC-1123 FQDN (lowercase alphanumeric labels separated by dots).",
  });

const certStatusSchema = z.enum(CERT_STATUSES);

const vectorClockSchema = z.record(z.string(), z.number().int().nonnegative());

const isoTimestampSchema = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: "expiresAt must be a valid ISO-8601 timestamp.",
  });

const privateKeyPemSchema = z
  .string()
  .trim()
  .min(32)
  .max(16384)
  .refine(
    (val) =>
      val.indexOf("-----BEGIN") !== -1 &&
      val.indexOf("PRIVATE KEY-----") !== -1 &&
      val.indexOf("-----END") !== -1,
    {
      message: "privateKeyPem must be a valid PEM-encoded private key block.",
    },
  );

export const f03CreateSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  hostname: rfc1123HostnameSchema,
  issuer: z.string().trim().min(2).max(64).default("letsencrypt"),
  certStatus: certStatusSchema.default("pending_dns"),
  incomingLamportClock: z.number().int().nonnegative().optional(),
  vectorClock: vectorClockSchema.optional(),
  nodeId: z.string().trim().min(1).max(64).default("edge-primary"),
  privateKeyPem: privateKeyPemSchema.optional(),
  expiresAt: isoTimestampSchema.nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f03UpdateSchema = z.object({
  id: z.string().trim().min(1).max(128),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  expectedVersion: z.number().int().positive(),
  hostname: rfc1123HostnameSchema.optional(),
  issuer: z.string().trim().min(2).max(64).optional(),
  certStatus: certStatusSchema.optional(),
  incomingLamportClock: z.number().int().nonnegative().optional(),
  vectorClock: vectorClockSchema.optional(),
  nodeId: z.string().trim().min(1).max(64).default("edge-primary"),
  privateKeyPem: privateKeyPemSchema.nullable().optional(),
  expiresAt: isoTimestampSchema.nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f03DeleteSchema = z.object({
  id: z.string().trim().min(1).max(128),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  expectedVersion: z.number().int().positive().optional(),
});

export type F03CreateInput = z.infer<typeof f03CreateSchema>;
export type F03UpdateInput = z.infer<typeof f03UpdateSchema>;
export type F03DeleteInput = z.infer<typeof f03DeleteSchema>;

export type VectorClock = Record<string, number>;

export function normalizeVectorClock(raw: unknown): VectorClock {
  const result: VectorClock = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return result;
  }
  const record = raw as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      result[key] = Math.floor(value);
    }
  }
  return result;
}

export function computeNextLamportClock(
  localClock: number,
  incomingClock?: number,
): number {
  const safeLocal =
    Number.isFinite(localClock) && localClock >= 0 ? Math.floor(localClock) : 0;
  const safeIncoming =
    typeof incomingClock === "number" &&
    Number.isFinite(incomingClock) &&
    incomingClock >= 0
      ? Math.floor(incomingClock)
      : 0;
  return Math.max(safeLocal, safeIncoming) + 1;
}

export function mergeVectorClocks(
  localClock: VectorClock,
  incomingClock: VectorClock,
  localNodeId?: string,
): VectorClock {
  const keySet: Record<string, boolean> = {};
  const localKeys = Object.keys(localClock);
  for (let i = 0; i < localKeys.length; i += 1) {
    keySet[localKeys[i]] = true;
  }
  const incomingKeys = Object.keys(incomingClock);
  for (let i = 0; i < incomingKeys.length; i += 1) {
    keySet[incomingKeys[i]] = true;
  }
  if (localNodeId && localNodeId.trim().length > 0) {
    keySet[localNodeId.trim()] = true;
  }

  const sortedKeys = Object.keys(keySet).sort();
  const merged: VectorClock = {};
  for (let i = 0; i < sortedKeys.length; i += 1) {
    const key = sortedKeys[i];
    const localVal = Object.prototype.hasOwnProperty.call(localClock, key)
      ? localClock[key]
      : 0;
    const incomingVal = Object.prototype.hasOwnProperty.call(incomingClock, key)
      ? incomingClock[key]
      : 0;
    merged[key] = Math.max(localVal, incomingVal);
  }

  if (localNodeId && localNodeId.trim().length > 0) {
    const nodeKey = localNodeId.trim();
    merged[nodeKey] = (merged[nodeKey] || 0) + 1;
  }

  return merged;
}

export function computeSnapshotDigest(params: {
  tenantId: string;
  hostname: string;
  certStatus: CertStatus;
  issuer: string;
  lamportClock: number;
  vectorClock: VectorClock;
  hasEncryptedPrivateKey: boolean;
  expiresAtIso: string | null;
}): string {
  return sha256Canonical({
    tenantId: params.tenantId,
    hostname: params.hostname,
    certStatus: params.certStatus,
    issuer: params.issuer,
    lamportClock: params.lamportClock,
    vectorClock: params.vectorClock,
    hasEncryptedPrivateKey: params.hasEncryptedPrivateKey,
    expiresAt: params.expiresAtIso,
  });
}

export interface SanitizedF03Domain {
  id: string;
  tenantId: string;
  hostname: string;
  certStatus: CertStatus;
  issuer: string;
  lamportClock: number;
  vectorClock: VectorClock;
  snapshotDigest: string;
  hasEncryptedPrivateKey: boolean;
  keyFingerprint: string | null;
  expiresAt: string | null;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export function sanitizeF03Row(row: F03StateRow): SanitizedF03Domain {
  const certStatus: CertStatus = isCertStatus(row.certStatus)
    ? row.certStatus
    : "pending_dns";
  const hasEncryptedPrivateKey = Boolean(
    row.encryptedKeyCipher && row.encryptedKeyIv && row.encryptedKeyTag,
  );
  const keyFingerprint = hasEncryptedPrivateKey
    ? sha256Canonical({
        iv: row.encryptedKeyIv,
        tag: row.encryptedKeyTag,
      }).slice(0, 16)
    : null;

  return {
    id: row.id,
    tenantId: row.tenantId,
    hostname: row.hostname,
    certStatus,
    issuer: row.issuer,
    lamportClock: row.lamportClock,
    vectorClock: normalizeVectorClock(row.vectorClockJson),
    snapshotDigest: row.snapshotDigest,
    hasEncryptedPrivateKey,
    keyFingerprint,
    expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
    version: row.version,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...(extraHeaders || {}),
    },
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  details?: unknown,
): Response {
  const payload: Record<string, unknown> = {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return jsonResponse(payload, status);
}

async function parseJsonBody(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const rawText = await req.text();
    if (!rawText || rawText.trim() === "") {
      return { ok: true, data: {} };
    }
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return {
      ok: false,
      response: errorResponse(
        400,
        "INVALID_JSON",
        "Request body must be valid JSON.",
      ),
    };
  }
}

function extractBodyTenantId(data: unknown): string | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return undefined;
  }
  const record = data as Record<string, unknown>;
  if (typeof record.workspaceId === "string" && record.workspaceId.trim()) {
    return record.workspaceId.trim();
  }
  if (typeof record.tenantId === "string" && record.tenantId.trim()) {
    return record.tenantId.trim();
  }
  return undefined;
}

function buildF03CloudEvent<T>(params: {
  subject: string;
  tenantId: string;
  data: T;
  signingSecret: string;
}): CloudEventEnvelope<T> {
  return buildCloudEventEnvelope({
    type: F03_EVENT_TYPE,
    source: F03_EVENT_SOURCE,
    subject: params.subject,
    tenantId: params.tenantId,
    data: params.data,
    signingSecret: params.signingSecret,
  });
}

export interface F03RouteHandlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF03Handlers(
  runtimeProvider: () => R29Batch1Runtime = () => getR29Batch1Runtime(),
): F03RouteHandlers {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const requestedTenantId = extractRequestedTenantId(req);
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      try {
        const url = new URL(req.url);
        const id = (url.searchParams.get("id") || "").trim();
        const limitParam = Number(url.searchParams.get("limit") || "50");
        const limit =
          Number.isFinite(limitParam) && limitParam >= 1 && limitParam <= 200
            ? Math.floor(limitParam)
            : 50;

        if (id) {
          const row = await runtime.repos.f03.findById(principal.tenantId, id);
          if (!row) {
            runtime.circuitBreaker.recordSuccess(principal.tenantId);
            return errorResponse(
              404,
              "ENTITY_NOT_FOUND",
              "Custom domain not found in tenant scope.",
            );
          }
          const sanitized = sanitizeF03Row(row);
          const auditTrail = await runtime.repos.auditLedger.listByEntity(
            principal.tenantId,
            row.id,
          );
          runtime.circuitBreaker.recordSuccess(principal.tenantId);

          const accept = (req.headers.get("accept") || "").toLowerCase();
          if (accept.indexOf("text/event-stream") !== -1) {
            const eventEnvelope = buildF03CloudEvent({
              subject: sanitized.id,
              tenantId: principal.tenantId,
              data: { action: "domain.snapshot", domain: sanitized },
              signingSecret: runtime.signingSecret,
            });
            const stream = createSseStream([
              {
                id: eventEnvelope.id,
                event: F03_EVENT_TYPE,
                data: eventEnvelope,
              },
            ]);
            return new Response(stream, {
              status: 200,
              headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-store",
              },
            });
          }

          return jsonResponse(
            {
              feature: F03_FEATURE_CODE,
              domain: sanitized,
              auditCount: auditTrail.length,
            },
            200,
          );
        }

        const rows = await runtime.repos.f03.listByTenant(
          principal.tenantId,
          limit,
        );
        const domains = rows.map((row) => sanitizeF03Row(row));
        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(
          {
            feature: F03_FEATURE_CODE,
            count: domains.length,
            domains,
          },
          200,
        );
      } catch {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return errorResponse(
          500,
          "INTERNAL_ERROR",
          "Failed to retrieve custom domain state.",
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const parsedBody = await parseJsonBody(req);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }

      const requestedTenantId = extractRequestedTenantId(
        req,
        extractBodyTenantId(parsedBody.data),
      );
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const validation = f03CreateSchema.safeParse(parsedBody.data);
      if (!validation.success) {
        return errorResponse(
          400,
          "VALIDATION_ERROR",
          "Invalid custom domain creation payload.",
          validation.error.issues,
        );
      }

      const input = validation.data;
      const idempKey = (req.headers.get("idempotency-key") || "").trim();
      const requestHash = sha256Canonical({
        method: "POST",
        tenantId: principal.tenantId,
        hostname: input.hostname,
        issuer: input.issuer,
        certStatus: input.certStatus,
        incomingLamportClock: input.incomingLamportClock ?? 0,
        vectorClock: input.vectorClock || {},
        nodeId: input.nodeId,
        hasPrivateKeyPem: Boolean(input.privateKeyPem),
        expiresAt: input.expiresAt ?? null,
        metadata: input.metadata || null,
      });

      try {
        if (idempKey) {
          const existingIdemp = await runtime.repos.idempotency.find(
            principal.tenantId,
            `${F03_ROUTE_KEY}:POST`,
            idempKey,
          );
          if (existingIdemp) {
            if (existingIdemp.requestHash !== requestHash) {
              return errorResponse(
                409,
                "IDEMPOTENCY_CONFLICT",
                "Idempotency-Key was already used with a different request payload.",
              );
            }
            runtime.circuitBreaker.recordSuccess(principal.tenantId);
            return jsonResponse(
              existingIdemp.responseJson,
              existingIdemp.responseCode,
              { "Idempotency-Replayed": "true" },
            );
          }
        }

        const lamportClock = computeNextLamportClock(
          0,
          input.incomingLamportClock,
        );
        const vectorClock = mergeVectorClocks(
          {},
          input.vectorClock || {},
          input.nodeId,
        );

        let encryptedKeyCipher: string | null = null;
        let encryptedKeyIv: string | null = null;
        let encryptedKeyTag: string | null = null;
        if (input.privateKeyPem) {
          const encrypted = encryptSecretAes256Gcm(
            input.privateKeyPem,
            runtime.signingSecret,
          );
          encryptedKeyCipher = encrypted.ciphertext;
          encryptedKeyIv = encrypted.iv;
          encryptedKeyTag = encrypted.authTag;
        }

        const expiresAtDate = input.expiresAt
          ? new Date(input.expiresAt)
          : input.certStatus === "active"
            ? new Date(Date.now() + DEFAULT_CERT_VALIDITY_MS)
            : null;
        const expiresAtIso = expiresAtDate ? expiresAtDate.toISOString() : null;

        const snapshotDigest = computeSnapshotDigest({
          tenantId: principal.tenantId,
          hostname: input.hostname,
          certStatus: input.certStatus,
          issuer: input.issuer,
          lamportClock,
          vectorClock,
          hasEncryptedPrivateKey: Boolean(encryptedKeyCipher),
          expiresAtIso,
        });

        const createdRow = await runtime.repos.f03.create({
          tenantId: principal.tenantId,
          hostname: input.hostname,
          certStatus: input.certStatus,
          issuer: input.issuer,
          lamportClock,
          vectorClockJson: vectorClock,
          snapshotDigest,
          encryptedKeyCipher,
          encryptedKeyIv,
          encryptedKeyTag,
          expiresAt: expiresAtDate,
          version: 1,
          createdBy: principal.actorId,
          updatedBy: principal.actorId,
        });

        const sanitized = sanitizeF03Row(createdRow);
        const auditRow = await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F03_FEATURE_CODE,
          entityId: createdRow.id,
          actorId: principal.actorId,
          action: "domain.created",
          amountCents: 0,
          payload: {
            hostname: sanitized.hostname,
            certStatus: sanitized.certStatus,
            issuer: sanitized.issuer,
            lamportClock: sanitized.lamportClock,
            vectorClock: sanitized.vectorClock,
            snapshotDigest: sanitized.snapshotDigest,
            hasEncryptedPrivateKey: sanitized.hasEncryptedPrivateKey,
            version: sanitized.version,
          },
        });

        const eventEnvelope = buildF03CloudEvent({
          subject: createdRow.id,
          tenantId: principal.tenantId,
          data: {
            action: "domain.created",
            domain: sanitized,
            auditEntryHash: auditRow.entryHash,
          },
          signingSecret: runtime.signingSecret,
        });

        const responseBody = {
          feature: F03_FEATURE_CODE,
          domain: sanitized,
          auditEntryHash: auditRow.entryHash,
          event: eventEnvelope,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey: `${F03_ROUTE_KEY}:POST`,
            idempKey,
            requestHash,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responseBody, 201);
      } catch {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return errorResponse(
          500,
          "INTERNAL_ERROR",
          "Failed to create custom branded domain.",
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const parsedBody = await parseJsonBody(req);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }

      const requestedTenantId = extractRequestedTenantId(
        req,
        extractBodyTenantId(parsedBody.data),
      );
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const validation = f03UpdateSchema.safeParse(parsedBody.data);
      if (!validation.success) {
        return errorResponse(
          400,
          "VALIDATION_ERROR",
          "Invalid custom domain update payload.",
          validation.error.issues,
        );
      }

      const input = validation.data;
      const idempKey = (req.headers.get("idempotency-key") || "").trim();
      const requestHash = sha256Canonical({
        method: "PATCH",
        tenantId: principal.tenantId,
        id: input.id,
        expectedVersion: input.expectedVersion,
        hostname: input.hostname ?? null,
        issuer: input.issuer ?? null,
        certStatus: input.certStatus ?? null,
        incomingLamportClock: input.incomingLamportClock ?? 0,
        vectorClock: input.vectorClock || {},
        nodeId: input.nodeId,
        privateKeyAction:
          input.privateKeyPem === undefined
            ? "keep"
            : input.privateKeyPem === null
              ? "clear"
              : "rotate",
        expiresAt: input.expiresAt === undefined ? "keep" : input.expiresAt,
        metadata: input.metadata || null,
      });

      try {
        if (idempKey) {
          const existingIdemp = await runtime.repos.idempotency.find(
            principal.tenantId,
            `${F03_ROUTE_KEY}:PATCH`,
            idempKey,
          );
          if (existingIdemp) {
            if (existingIdemp.requestHash !== requestHash) {
              return errorResponse(
                409,
                "IDEMPOTENCY_CONFLICT",
                "Idempotency-Key was already used with a different update payload.",
              );
            }
            runtime.circuitBreaker.recordSuccess(principal.tenantId);
            return jsonResponse(
              existingIdemp.responseJson,
              existingIdemp.responseCode,
              { "Idempotency-Replayed": "true" },
            );
          }
        }

        const existing = await runtime.repos.f03.findById(
          principal.tenantId,
          input.id,
        );
        if (!existing) {
          runtime.circuitBreaker.recordSuccess(principal.tenantId);
          return errorResponse(
            404,
            "ENTITY_NOT_FOUND",
            "Custom domain not found in tenant scope.",
          );
        }

        const currentStatus: CertStatus = isCertStatus(existing.certStatus)
          ? existing.certStatus
          : "pending_dns";
        const nextStatus: CertStatus = input.certStatus ?? currentStatus;

        if (!canTransitionCertStatus(currentStatus, nextStatus)) {
          return errorResponse(
            422,
            "INVALID_CERT_STATE_TRANSITION",
            `Cannot transition ACME/TLS certificate status from "${currentStatus}" to "${nextStatus}".`,
          );
        }

        const nextHostname = input.hostname ?? existing.hostname;
        const nextIssuer = input.issuer ?? existing.issuer;
        const nextLamportClock = computeNextLamportClock(
          existing.lamportClock,
          input.incomingLamportClock,
        );
        const existingVectorClock = normalizeVectorClock(
          existing.vectorClockJson,
        );
        const nextVectorClock = mergeVectorClocks(
          existingVectorClock,
          input.vectorClock || {},
          input.nodeId,
        );

        let encryptedKeyCipher = existing.encryptedKeyCipher;
        let encryptedKeyIv = existing.encryptedKeyIv;
        let encryptedKeyTag = existing.encryptedKeyTag;

        if (input.privateKeyPem === null) {
          encryptedKeyCipher = null;
          encryptedKeyIv = null;
          encryptedKeyTag = null;
        } else if (typeof input.privateKeyPem === "string") {
          const encrypted = encryptSecretAes256Gcm(
            input.privateKeyPem,
            runtime.signingSecret,
          );
          encryptedKeyCipher = encrypted.ciphertext;
          encryptedKeyIv = encrypted.iv;
          encryptedKeyTag = encrypted.authTag;
        }

        let nextExpiresAt: Date | null = existing.expiresAt
          ? new Date(existing.expiresAt)
          : null;
        if (input.expiresAt === null) {
          nextExpiresAt = null;
        } else if (typeof input.expiresAt === "string") {
          nextExpiresAt = new Date(input.expiresAt);
        } else if (nextStatus === "active" && !nextExpiresAt) {
          nextExpiresAt = new Date(Date.now() + DEFAULT_CERT_VALIDITY_MS);
        }

        const nextExpiresAtIso = nextExpiresAt
          ? nextExpiresAt.toISOString()
          : null;

        const nextSnapshotDigest = computeSnapshotDigest({
          tenantId: principal.tenantId,
          hostname: nextHostname,
          certStatus: nextStatus,
          issuer: nextIssuer,
          lamportClock: nextLamportClock,
          vectorClock: nextVectorClock,
          hasEncryptedPrivateKey: Boolean(encryptedKeyCipher),
          expiresAtIso: nextExpiresAtIso,
        });

        const updatedRow = await runtime.repos.f03.updateOptimistic({
          tenantId: principal.tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            hostname: nextHostname,
            certStatus: nextStatus,
            issuer: nextIssuer,
            lamportClock: nextLamportClock,
            vectorClockJson: nextVectorClock,
            snapshotDigest: nextSnapshotDigest,
            encryptedKeyCipher,
            encryptedKeyIv,
            encryptedKeyTag,
            expiresAt: nextExpiresAt,
            updatedBy: principal.actorId,
          },
        });

        const sanitized = sanitizeF03Row(updatedRow);
        const auditRow = await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F03_FEATURE_CODE,
          entityId: updatedRow.id,
          actorId: principal.actorId,
          action: "domain.updated",
          amountCents: 0,
          payload: {
            previousCertStatus: currentStatus,
            certStatus: sanitized.certStatus,
            hostname: sanitized.hostname,
            issuer: sanitized.issuer,
            lamportClock: sanitized.lamportClock,
            vectorClock: sanitized.vectorClock,
            snapshotDigest: sanitized.snapshotDigest,
            hasEncryptedPrivateKey: sanitized.hasEncryptedPrivateKey,
            version: sanitized.version,
          },
        });

        const eventEnvelope = buildF03CloudEvent({
          subject: updatedRow.id,
          tenantId: principal.tenantId,
          data: {
            action: "domain.updated",
            previousCertStatus: currentStatus,
            domain: sanitized,
            auditEntryHash: auditRow.entryHash,
          },
          signingSecret: runtime.signingSecret,
        });

        const responseBody = {
          feature: F03_FEATURE_CODE,
          domain: sanitized,
          auditEntryHash: auditRow.entryHash,
          event: eventEnvelope,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey: `${F03_ROUTE_KEY}:PATCH`,
            idempKey,
            requestHash,
            responseCode: 200,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responseBody, 200);
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return errorResponse(409, "OPTIMISTIC_LOCK_CONFLICT", err.message);
        }
        if (err instanceof EntityNotFoundError) {
          return errorResponse(404, "ENTITY_NOT_FOUND", err.message);
        }
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return errorResponse(
          500,
          "INTERNAL_ERROR",
          "Failed to update custom branded domain.",
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const parsedBody = await parseJsonBody(req);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }

      const url = new URL(req.url);
      const bodyObj =
        parsedBody.data &&
        typeof parsedBody.data === "object" &&
        !Array.isArray(parsedBody.data)
          ? (parsedBody.data as Record<string, unknown>)
          : {};

      const mergedPayload: Record<string, unknown> = {
        ...bodyObj,
        id:
          typeof bodyObj.id === "string" && bodyObj.id.trim()
            ? bodyObj.id.trim()
            : (url.searchParams.get("id") || "").trim(),
      };

      const requestedTenantId = extractRequestedTenantId(
        req,
        extractBodyTenantId(mergedPayload),
      );
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const validation = f03DeleteSchema.safeParse(mergedPayload);
      if (!validation.success) {
        return errorResponse(
          400,
          "VALIDATION_ERROR",
          "Invalid custom domain delete payload.",
          validation.error.issues,
        );
      }

      const input = validation.data;
      const idempKey = (req.headers.get("idempotency-key") || "").trim();
      const requestHash = sha256Canonical({
        method: "DELETE",
        tenantId: principal.tenantId,
        id: input.id,
        expectedVersion: input.expectedVersion ?? null,
      });

      try {
        if (idempKey) {
          const existingIdemp = await runtime.repos.idempotency.find(
            principal.tenantId,
            `${F03_ROUTE_KEY}:DELETE`,
            idempKey,
          );
          if (existingIdemp) {
            if (existingIdemp.requestHash !== requestHash) {
              return errorResponse(
                409,
                "IDEMPOTENCY_CONFLICT",
                "Idempotency-Key was already used with a different delete payload.",
              );
            }
            runtime.circuitBreaker.recordSuccess(principal.tenantId);
            return jsonResponse(
              existingIdemp.responseJson,
              existingIdemp.responseCode,
              { "Idempotency-Replayed": "true" },
            );
          }
        }

        const existing = await runtime.repos.f03.findById(
          principal.tenantId,
          input.id,
        );
        if (!existing) {
          runtime.circuitBreaker.recordSuccess(principal.tenantId);
          return errorResponse(
            404,
            "ENTITY_NOT_FOUND",
            "Custom domain not found in tenant scope.",
          );
        }

        if (
          typeof input.expectedVersion === "number" &&
          existing.version !== input.expectedVersion
        ) {
          return errorResponse(
            409,
            "OPTIMISTIC_LOCK_CONFLICT",
            `Version conflict: expected ${input.expectedVersion}, actual ${existing.version}.`,
          );
        }

        const deleted = await runtime.repos.f03.deleteById(
          principal.tenantId,
          input.id,
        );
        if (!deleted) {
          return errorResponse(
            404,
            "ENTITY_NOT_FOUND",
            "Custom domain not found in tenant scope.",
          );
        }

        const sanitized = sanitizeF03Row(existing);
        const auditRow = await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F03_FEATURE_CODE,
          entityId: existing.id,
          actorId: principal.actorId,
          action: "domain.deleted",
          amountCents: 0,
          payload: {
            hostname: sanitized.hostname,
            certStatus: sanitized.certStatus,
            lamportClock: sanitized.lamportClock,
            snapshotDigest: sanitized.snapshotDigest,
            version: sanitized.version,
          },
        });

        const eventEnvelope = buildF03CloudEvent({
          subject: existing.id,
          tenantId: principal.tenantId,
          data: {
            action: "domain.deleted",
            deletedId: existing.id,
            hostname: sanitized.hostname,
            auditEntryHash: auditRow.entryHash,
          },
          signingSecret: runtime.signingSecret,
        });

        const responseBody = {
          feature: F03_FEATURE_CODE,
          deleted: true,
          id: existing.id,
          hostname: sanitized.hostname,
          auditEntryHash: auditRow.entryHash,
          event: eventEnvelope,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey: `${F03_ROUTE_KEY}:DELETE`,
            idempKey,
            requestHash,
            responseCode: 200,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responseBody, 200);
      } catch {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return errorResponse(
          500,
          "INTERNAL_ERROR",
          "Failed to delete custom branded domain.",
        );
      }
    },
  };
}
