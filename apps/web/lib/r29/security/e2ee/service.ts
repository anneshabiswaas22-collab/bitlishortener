import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch4Request,
  extractBatch4TenantId,
  getR29Batch4Runtime,
  type R29Batch4Runtime,
} from "@/lib/r29/batch4/composition-root";
import type { F18E2eeVaultRow } from "@/lib/r29/batch4/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F18_FEATURE_CODE = "R29-F18";
export const F18_ROUTE_KEY =
  "/api/v2/bitlishortener/r08-zero-knowledge-e2ee-sensitive-vault-mode";
export const F18_EVENT_TYPE =
  "com.meridian.r29.r08_zero_knowledge_e2ee_sensitive_vault_mode.v1";

export const f18CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  secretSlug: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  plaintext: z.string().min(1).max(16384),
  classification: z
    .enum(["confidential", "restricted", "pii"])
    .default("confidential"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f18UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  rotateKey: z.boolean().optional(),
  plaintext: z.string().min(1).max(16384).optional(),
  classification: z.enum(["confidential", "restricted", "pii"]).optional(),
  status: z.enum(["sealed", "rotated", "revoked"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface E2eeEnvelope {
  cipherSuite: "aes-256-gcm";
  keyVersion: number;
  ivBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
  plaintextSha256: string;
  envelopeSha256: string;
}

export function deriveTenantVaultKey(
  masterSecret: string,
  tenantId: string,
  keyVersion: number,
): Buffer {
  const derived = hkdfSync(
    "sha256",
    Buffer.from(masterSecret, "utf8"),
    Buffer.from(`r29-f18-vault:${tenantId}`, "utf8"),
    Buffer.from(`key-version:${keyVersion}`, "utf8"),
    32,
  );
  return Buffer.from(derived);
}

export function encryptVaultSecret(params: {
  masterSecret: string;
  tenantId: string;
  secretSlug: string;
  plaintext: string;
  keyVersion: number;
}): E2eeEnvelope {
  const key = deriveTenantVaultKey(
    params.masterSecret,
    params.tenantId,
    params.keyVersion,
  );
  const iv = randomBytes(12);
  const aad = Buffer.from(
    `${params.tenantId}:${params.secretSlug}:v${params.keyVersion}`,
    "utf8",
  );
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([
    cipher.update(params.plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  const plaintextSha256 = createHash("sha256")
    .update(params.plaintext, "utf8")
    .digest("hex");
  const ivBase64 = iv.toString("base64");
  const authTagBase64 = authTag.toString("base64");
  const ciphertextBase64 = encrypted.toString("base64");
  const envelopeSha256 = sha256Canonical({
    cipherSuite: "aes-256-gcm",
    keyVersion: params.keyVersion,
    ivBase64,
    authTagBase64,
    ciphertextBase64,
    plaintextSha256,
  });

  return {
    cipherSuite: "aes-256-gcm",
    keyVersion: params.keyVersion,
    ivBase64,
    authTagBase64,
    ciphertextBase64,
    plaintextSha256,
    envelopeSha256,
  };
}

export function decryptVaultSecret(params: {
  masterSecret: string;
  tenantId: string;
  secretSlug: string;
  envelope: E2eeEnvelope;
}): string {
  const key = deriveTenantVaultKey(
    params.masterSecret,
    params.tenantId,
    params.envelope.keyVersion,
  );
  const iv = Buffer.from(params.envelope.ivBase64, "base64");
  const authTag = Buffer.from(params.envelope.authTagBase64, "base64");
  const ciphertext = Buffer.from(params.envelope.ciphertextBase64, "base64");
  const aad = Buffer.from(
    `${params.tenantId}:${params.secretSlug}:v${params.envelope.keyVersion}`,
    "utf8",
  );
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");

  const actualHash = createHash("sha256")
    .update(decrypted, "utf8")
    .digest("hex");
  const a = Buffer.from(actualHash, "hex");
  const b = Buffer.from(params.envelope.plaintextSha256, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error("Vault plaintext integrity checksum mismatch.");
  }
  return decrypted;
}

function redactVaultRow(row: F18E2eeVaultRow) {
  const payload =
    row.payloadJson && typeof row.payloadJson === "object"
      ? (row.payloadJson as Record<string, unknown>)
      : {};
  const envelope =
    payload.envelope && typeof payload.envelope === "object"
      ? (payload.envelope as Record<string, unknown>)
      : {};
  return {
    id: row.id,
    tenantId: row.tenantId,
    secretSlug: row.secretSlug,
    keyVersion: row.keyVersion,
    cipherSuite: row.cipherSuite,
    status: row.status,
    classification:
      typeof payload.classification === "string"
        ? payload.classification
        : "confidential",
    envelopeSha256:
      typeof envelope.envelopeSha256 === "string"
        ? envelope.envelopeSha256
        : null,
    version: row.version,
    auditChecksum: row.auditChecksum,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export function createF18Handlers(
  getRuntime: () => R29Batch4Runtime = getR29Batch4Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch4TenantId(req);
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const rows = await runtime.repos.f18Vault.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F18_FEATURE_CODE,
            tenantId: auth.principal.tenantId,
            items: rows.map(redactVaultRow),
            count: rows.length,
          },
          200,
        );
      } catch (error) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to list E2EE vault records.",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f18CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F18 E2EE vault payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey =
        req.headers.get("idempotency-key")?.trim() || undefined;

      try {
        if (idempotencyKey) {
          const existing = await runtime.repos.idempotency.find(
            tenantId,
            F18_ROUTE_KEY,
            idempotencyKey,
          );
          if (existing) {
            return jsonResponse(
              {
                ...(existing.responseJson as Record<string, unknown>),
                idempotentReplay: true,
              },
              existing.responseCode,
            );
          }
        }

        const keyVersion = 1;
        const envelope = encryptVaultSecret({
          masterSecret: runtime.signingSecret,
          tenantId,
          secretSlug: input.secretSlug,
          plaintext: input.plaintext,
          keyVersion,
        });

        const payloadJson = {
          classification: input.classification,
          envelope,
          metadata: input.metadata ?? {},
          zeroKnowledgeMode: true,
        };
        const auditChecksum = sha256Canonical({
          feature: F18_FEATURE_CODE,
          tenantId,
          secretSlug: input.secretSlug,
          keyVersion,
          envelopeSha256: envelope.envelopeSha256,
        });

        const created = await runtime.repos.f18Vault.create({
          tenantId,
          idempotencyKey: idempotencyKey ?? null,
          secretSlug: input.secretSlug,
          keyVersion,
          cipherSuite: "aes-256-gcm",
          status: "sealed",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F18_EVENT_TYPE,
          source: F18_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            secretSlug: created.secretSlug,
            keyVersion: created.keyVersion,
            cipherSuite: created.cipherSuite,
            classification: input.classification,
            envelopeSha256: envelope.envelopeSha256,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F18_FEATURE_CODE,
          entityId: created.id,
          action: "vault.seal",
          actorId: auth.principal.actorId,
          payload: {
            secretSlug: created.secretSlug,
            keyVersion: created.keyVersion,
            envelopeSha256: envelope.envelopeSha256,
          },
        });

        const responseBody = {
          feature: F18_FEATURE_CODE,
          tenantId,
          item: redactVaultRow(created),
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F18_ROUTE_KEY,
            idempKey: idempotencyKey,
            requestHash: sha256Canonical({
              secretSlug: input.secretSlug,
              classification: input.classification,
              envelopeSha256: envelope.envelopeSha256,
            }),
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(responseBody, 201);
      } catch (error) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to seal vault secret.",
            },
          },
          500,
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f18UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F18 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const current = await runtime.repos.f18Vault.findById(
          tenantId,
          input.id,
        );
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Vault secret not found for tenant.",
              },
            },
            404,
          );
        }

        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? (current.payloadJson as Record<string, unknown>)
            : {};
        let currentEnvelope = currentPayload.envelope as E2eeEnvelope;
        let nextKeyVersion = current.keyVersion;
        let nextStatus = input.status ?? current.status;

        if (input.rotateKey || input.plaintext) {
          const plaintext =
            input.plaintext ??
            decryptVaultSecret({
              masterSecret: runtime.signingSecret,
              tenantId,
              secretSlug: current.secretSlug,
              envelope: currentEnvelope,
            });
          nextKeyVersion = input.rotateKey
            ? current.keyVersion + 1
            : current.keyVersion;
          currentEnvelope = encryptVaultSecret({
            masterSecret: runtime.signingSecret,
            tenantId,
            secretSlug: current.secretSlug,
            plaintext,
            keyVersion: nextKeyVersion,
          });
          if (input.rotateKey && !input.status) {
            nextStatus = "rotated";
          }
        }

        const nextClassification =
          input.classification ??
          (typeof currentPayload.classification === "string"
            ? currentPayload.classification
            : "confidential");
        const nextPayload = {
          ...currentPayload,
          classification: nextClassification,
          envelope: currentEnvelope,
          metadata: input.metadata ?? currentPayload.metadata ?? {},
        };

        const nextAuditChecksum = sha256Canonical({
          feature: F18_FEATURE_CODE,
          tenantId,
          secretSlug: current.secretSlug,
          keyVersion: nextKeyVersion,
          status: nextStatus,
          envelopeSha256: currentEnvelope.envelopeSha256,
        });

        const updated = await runtime.repos.f18Vault.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            keyVersion: nextKeyVersion,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum: nextAuditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F18_FEATURE_CODE,
          entityId: updated.id,
          action: input.rotateKey ? "vault.rotate_key" : "vault.update",
          actorId: auth.principal.actorId,
          payload: {
            secretSlug: updated.secretSlug,
            keyVersion: updated.keyVersion,
            status: updated.status,
            version: updated.version,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          {
            feature: F18_FEATURE_CODE,
            tenantId,
            item: redactVaultRow(updated),
          },
          200,
        );
      } catch (error) {
        if (error instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: error.message,
              },
            },
            409,
          );
        }
        if (error instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to update vault record.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      const requestedTenantId = extractBatch4TenantId(req);
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;
      if (!id) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Query parameter 'id' is required.",
            },
          },
          400,
        );
      }

      try {
        await runtime.repos.f18Vault.deleteById(auth.principal.tenantId, id);
        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F18_FEATURE_CODE,
          entityId: id,
          action: "vault.delete",
          actorId: auth.principal.actorId,
          payload: { id },
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          { feature: F18_FEATURE_CODE, deleted: true, id },
          200,
        );
      } catch (error) {
        if (error instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to delete vault record.",
            },
          },
          500,
        );
      }
    },
  };
}
