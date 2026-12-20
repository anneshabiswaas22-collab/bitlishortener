import { z } from "zod";
import {
  authorizeBatch2Request,
  extractBatch2TenantId,
  getR29Batch2Runtime,
  type R29Batch2Runtime,
} from "../../batch2/composition-root";
import type { F08StateRow } from "../../batch2/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "../../shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  createSseStream,
  sha256Canonical,
  type CloudEventEnvelope,
} from "../../shared/resilience";

export const F08_FEATURE_CODE = "R29-F08" as const;
export const F08_ROUTE_KEY =
  "/api/v2/bitlishortener/real-time-clickstream-sync-to-r07-r26" as const;
export const F08_EVENT_TYPE =
  "com.meridian.r29.real_time_clickstream_sync_to_r07_r26.v1" as const;

export const F08_ALLOWED_CAPABILITIES = [
  "clickstream.read",
  "r07.telemetry.write",
  "r26.crm.upsert",
] as const;

export type F08Capability = (typeof F08_ALLOWED_CAPABILITIES)[number];
export type F08AbiVersion = "v1" | "v2";
export type F08TargetSystem = "R07" | "R26" | "BOTH";
export type F08Status = "active" | "paused" | "synced" | "degraded";

const ALLOWED_CAPABILITY_SET = new Set<string>(F08_ALLOWED_CAPABILITIES);

export const f08ClickstreamEventSchema = z.object({
  eventId: z.string().min(1).max(128),
  eventName: z.string().min(1).max(128).default("link_clicked"),
  distinctId: z.string().min(1).max(128),
  contactEmail: z.string().email().optional(),
  shortUrl: z.string().url(),
  destinationUrl: z.string().url(),
  occurredAt: z.string().min(1).max(64),
  country: z.string().min(2).max(16).optional(),
  device: z.string().min(1).max(64).optional(),
  utmSource: z.string().min(1).max(128).optional(),
  utmCampaign: z.string().min(1).max(128).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

export type F08ClickstreamEvent = z.infer<typeof f08ClickstreamEventSchema>;

export const f08ConnectorManifestSchema = z.object({
  manifestId: z.string().min(1).max(128),
  abiVersion: z.enum(["v1", "v2"]).default("v2"),
  capabilities: z.array(z.string().min(1).max(64)).min(1).max(16),
  endpointUrl: z.string().url().optional(),
  batchWindowMs: z.number().int().min(50).max(60_000).default(1000),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F08ConnectorManifest = z.infer<typeof f08ConnectorManifestSchema>;

export const f08CreateSchema = z.object({
  tenantId: z.string().min(1).max(128).optional(),
  workspaceId: z.string().min(1).max(128).optional(),
  connectorName: z.string().min(1).max(128),
  targetSystem: z.enum(["R07", "R26", "BOTH"]),
  status: z.enum(["active", "paused", "synced", "degraded"]).default("synced"),
  abiVersion: z.enum(["v1", "v2"]).optional(),
  manifest: f08ConnectorManifestSchema,
  clickstreamBatch: z.array(f08ClickstreamEventSchema).max(500).default([]),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F08CreateInput = z.infer<typeof f08CreateSchema>;

export const f08UpdateSchema = z.object({
  id: z.string().min(1).max(128),
  tenantId: z.string().min(1).max(128).optional(),
  workspaceId: z.string().min(1).max(128).optional(),
  expectedVersion: z.number().int().positive(),
  connectorName: z.string().min(1).max(128).optional(),
  targetSystem: z.enum(["R07", "R26", "BOTH"]).optional(),
  status: z.enum(["active", "paused", "synced", "degraded"]).optional(),
  abiVersion: z.enum(["v1", "v2"]).optional(),
  manifest: f08ConnectorManifestSchema.optional(),
  clickstreamBatch: z.array(f08ClickstreamEventSchema).max(500).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F08UpdateInput = z.infer<typeof f08UpdateSchema>;

export interface ManifestValidationResult {
  valid: boolean;
  normalizedCapabilities: F08Capability[];
  deniedCapabilities: string[];
  missingCapabilities: F08Capability[];
  error?: string;
}

export function validateConnectorManifest(
  manifest: F08ConnectorManifest,
  targetSystem: F08TargetSystem,
): ManifestValidationResult {
  const deniedCapabilities: string[] = [];
  const uniqueAllowed = new Set<F08Capability>();

  for (let i = 0; i < manifest.capabilities.length; i += 1) {
    const cap = manifest.capabilities[i];
    if (!ALLOWED_CAPABILITY_SET.has(cap)) {
      deniedCapabilities.push(cap);
    } else {
      uniqueAllowed.add(cap as F08Capability);
    }
  }

  if (deniedCapabilities.length > 0) {
    return {
      valid: false,
      normalizedCapabilities: Array.from(uniqueAllowed).sort(),
      deniedCapabilities,
      missingCapabilities: [],
      error: `Disallowed connector capabilities: ${deniedCapabilities.join(", ")}`,
    };
  }

  const required: F08Capability[] = ["clickstream.read"];
  if (targetSystem === "R07" || targetSystem === "BOTH") {
    required.push("r07.telemetry.write");
  }
  if (targetSystem === "R26" || targetSystem === "BOTH") {
    required.push("r26.crm.upsert");
  }

  const missingCapabilities: F08Capability[] = [];
  for (let i = 0; i < required.length; i += 1) {
    const reqCap = required[i];
    if (!uniqueAllowed.has(reqCap)) {
      missingCapabilities.push(reqCap);
    }
  }

  if (missingCapabilities.length > 0) {
    return {
      valid: false,
      normalizedCapabilities: Array.from(uniqueAllowed).sort(),
      deniedCapabilities: [],
      missingCapabilities,
      error: `Missing required capabilities for target ${targetSystem}: ${missingCapabilities.join(", ")}`,
    };
  }

  return {
    valid: true,
    normalizedCapabilities: Array.from(uniqueAllowed).sort(),
    deniedCapabilities: [],
    missingCapabilities: [],
  };
}

export interface R07TelemetryRecord {
  event: string;
  distinct_id: string;
  timestamp: string;
  properties: Record<string, unknown>;
  $set?: Record<string, unknown>;
}

export interface R26CrmUpsertRecord {
  external_id: string;
  email: string | null;
  activity_type: string;
  occurred_at: string;
  abi_version: F08AbiVersion;
  attributes: Record<string, unknown>;
}

export interface AbiLensTransformResult {
  abiVersion: F08AbiVersion;
  targetSystem: F08TargetSystem;
  r07Records: R07TelemetryRecord[];
  r26Records: R26CrmUpsertRecord[];
  syncedEvents: number;
}

export function transformClickstreamBatch(params: {
  tenantId: string;
  connectorName: string;
  targetSystem: F08TargetSystem;
  abiVersion: F08AbiVersion;
  batch: F08ClickstreamEvent[];
}): AbiLensTransformResult {
  const includeR07 =
    params.targetSystem === "R07" || params.targetSystem === "BOTH";
  const includeR26 =
    params.targetSystem === "R26" || params.targetSystem === "BOTH";

  const r07Records: R07TelemetryRecord[] = [];
  const r26Records: R26CrmUpsertRecord[] = [];

  for (let i = 0; i < params.batch.length; i += 1) {
    const evt = params.batch[i];
    const baseProps = evt.properties ? { ...evt.properties } : {};

    if (includeR07) {
      if (params.abiVersion === "v1") {
        r07Records.push({
          event: evt.eventName,
          distinct_id: evt.distinctId,
          timestamp: evt.occurredAt,
          properties: {
            ...baseProps,
            event_id: evt.eventId,
            short_url: evt.shortUrl,
            destination_url: evt.destinationUrl,
            country: evt.country ?? null,
            device: evt.device ?? null,
            utm_source: evt.utmSource ?? null,
            abi_version: "v1",
          },
        });
      } else {
        r07Records.push({
          event: evt.eventName,
          distinct_id: evt.distinctId,
          timestamp: evt.occurredAt,
          $set: {
            last_clicked_url: evt.shortUrl,
            last_seen_country: evt.country ?? null,
            last_seen_device: evt.device ?? null,
          },
          properties: {
            ...baseProps,
            $lib: "meridian-r29-f08",
            $current_url: evt.destinationUrl,
            event_id: evt.eventId,
            short_url: evt.shortUrl,
            destination_url: evt.destinationUrl,
            geo_country: evt.country ?? null,
            device_type: evt.device ?? null,
            utm_source: evt.utmSource ?? null,
            utm_campaign: evt.utmCampaign ?? null,
            tenant_id: params.tenantId,
            connector_name: params.connectorName,
            abi_version: "v2",
          },
        });
      }
    }

    if (includeR26) {
      if (params.abiVersion === "v1") {
        r26Records.push({
          external_id: evt.distinctId,
          email: evt.contactEmail ?? null,
          activity_type: evt.eventName,
          occurred_at: evt.occurredAt,
          abi_version: "v1",
          attributes: {
            ...baseProps,
            event_id: evt.eventId,
            short_url: evt.shortUrl,
            destination_url: evt.destinationUrl,
            country: evt.country ?? null,
            device: evt.device ?? null,
          },
        });
      } else {
        r26Records.push({
          external_id: evt.distinctId,
          email: evt.contactEmail ?? null,
          activity_type: evt.eventName,
          occurred_at: evt.occurredAt,
          abi_version: "v2",
          attributes: {
            engagement: {
              event_id: evt.eventId,
              short_url: evt.shortUrl,
              destination_url: evt.destinationUrl,
              utm_source: evt.utmSource ?? null,
              utm_campaign: evt.utmCampaign ?? null,
              geo_country: evt.country ?? null,
              device_type: evt.device ?? null,
            },
            sync_meta: {
              tenant_id: params.tenantId,
              connector_name: params.connectorName,
              abi_version: "v2",
            },
            custom_fields: baseProps,
          },
        });
      }
    }
  }

  return {
    abiVersion: params.abiVersion,
    targetSystem: params.targetSystem,
    r07Records,
    r26Records,
    syncedEvents: r07Records.length + r26Records.length,
  };
}

interface StoredF08Payload {
  abiVersion: F08AbiVersion;
  manifest: F08ConnectorManifest;
  normalizedCapabilities: F08Capability[];
  clickstreamBatch: F08ClickstreamEvent[];
  transformed: AbiLensTransformResult;
  metadata: Record<string, unknown>;
}

function parseStoredPayload(raw: unknown): Partial<StoredF08Payload> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  return raw as Partial<StoredF08Payload>;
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

async function readJsonBody(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data: unknown = await req.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      ),
    };
  }
}

function extractBodyTenantId(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.workspaceId === "string" &&
    obj.workspaceId.trim().length > 0
  ) {
    return obj.workspaceId.trim();
  }
  if (typeof obj.tenantId === "string" && obj.tenantId.trim().length > 0) {
    return obj.tenantId.trim();
  }
  return undefined;
}

function extractIdempotencyKey(req: Request): string | null {
  const key = req.headers.get("idempotency-key");
  if (!key) {
    return null;
  }
  const trimmed = key.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export interface F08RouteHandlers {
  GET(req: Request): Promise<Response>;
  POST(req: Request): Promise<Response>;
  PATCH(req: Request): Promise<Response>;
  DELETE(req: Request): Promise<Response>;
}

export function createF08Handlers(
  runtimeProvider: () => R29Batch2Runtime = () => getR29Batch2Runtime(),
): F08RouteHandlers {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const requestedTenantId = extractBatch2TenantId(req);
      const auth = await authorizeBatch2Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const url = new URL(req.url);
      const idParam = url.searchParams.get("id")?.trim() || "";
      const streamParam = url.searchParams.get("stream")?.trim() || "";
      const limitRaw = Number(url.searchParams.get("limit") || "50");
      const limit = Number.isFinite(limitRaw)
        ? Math.min(100, Math.max(1, Math.floor(limitRaw)))
        : 50;

      try {
        let items: F08StateRow[];
        if (idParam.length > 0) {
          const single = await runtime.repos.f08.findById(
            principal.tenantId,
            idParam,
          );
          if (!single) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message:
                    "Clickstream sync connector not found in tenant scope.",
                },
              },
              404,
            );
          }
          items = [single];
        } else {
          items = await runtime.repos.f08.listByTenant(
            principal.tenantId,
            limit,
          );
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);

        const event: CloudEventEnvelope<{
          action: "listed";
          count: number;
          itemIds: string[];
        }> = buildCloudEventEnvelope({
          type: F08_EVENT_TYPE,
          source: F08_ROUTE_KEY,
          subject: idParam || principal.tenantId,
          tenantId: principal.tenantId,
          data: {
            action: "listed",
            count: items.length,
            itemIds: items.map((row) => row.id),
          },
          signingSecret: runtime.signingSecret,
        });

        if (streamParam === "1") {
          const sseEvents: Array<{
            event: string;
            id?: string;
            data: unknown;
          }> = items.map((row) => ({
            id: row.id,
            event: "clickstream.sync.item",
            data: {
              featureCode: F08_FEATURE_CODE,
              item: row,
              auditChecksum: row.auditChecksum,
            },
          }));
          sseEvents.push({
            id: event.id,
            event: "clickstream.sync.complete",
            data: {
              featureCode: F08_FEATURE_CODE,
              count: items.length,
              event,
            },
          });

          return new Response(createSseStream(sseEvents), {
            status: 200,
            headers: {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-cache, no-transform",
              Connection: "keep-alive",
            },
          });
        }

        return jsonResponse(
          {
            featureCode: F08_FEATURE_CODE,
            items,
            count: items.length,
            event,
          },
          200,
        );
      } catch (err) {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                err instanceof Error
                  ? err.message
                  : "Failed to retrieve clickstream sync connectors.",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const bodyResult = await readJsonBody(req);
      if (!bodyResult.ok) {
        return bodyResult.response;
      }

      const requestedTenantId = extractBatch2TenantId(
        req,
        extractBodyTenantId(bodyResult.data),
      );
      const auth = await authorizeBatch2Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const parsed = f08CreateSchema.safeParse(bodyResult.data);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid clickstream sync connector payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const effectiveAbiVersion: F08AbiVersion =
        input.abiVersion ?? input.manifest.abiVersion;

      const manifestCheck = validateConnectorManifest(
        input.manifest,
        input.targetSystem,
      );
      if (!manifestCheck.valid) {
        return jsonResponse(
          {
            error: {
              code: "CAPABILITY_MANIFEST_REJECTED",
              message:
                manifestCheck.error ||
                "Connector manifest capability validation failed.",
              deniedCapabilities: manifestCheck.deniedCapabilities,
              missingCapabilities: manifestCheck.missingCapabilities,
            },
          },
          422,
        );
      }

      const idempKey = extractIdempotencyKey(req);
      const requestHash = sha256Canonical({
        connectorName: input.connectorName,
        targetSystem: input.targetSystem,
        status: input.status,
        abiVersion: effectiveAbiVersion,
        manifest: input.manifest,
        clickstreamBatch: input.clickstreamBatch,
        metadata: input.metadata ?? {},
      });

      try {
        if (idempKey) {
          const existingIdemp = await runtime.repos.idempotency.find(
            principal.tenantId,
            F08_ROUTE_KEY,
            idempKey,
          );
          if (existingIdemp) {
            if (existingIdemp.requestHash !== requestHash) {
              return jsonResponse(
                {
                  error: {
                    code: "IDEMPOTENCY_CONFLICT",
                    message:
                      "Idempotency-Key already used with a different request payload.",
                  },
                },
                409,
              );
            }
            return jsonResponse(
              existingIdemp.responseJson,
              existingIdemp.responseCode,
              { "Idempotency-Replayed": "true" },
            );
          }
        }

        const transformed = transformClickstreamBatch({
          tenantId: principal.tenantId,
          connectorName: input.connectorName,
          targetSystem: input.targetSystem,
          abiVersion: effectiveAbiVersion,
          batch: input.clickstreamBatch,
        });

        const payloadJson: StoredF08Payload = {
          abiVersion: effectiveAbiVersion,
          manifest: {
            ...input.manifest,
            abiVersion: effectiveAbiVersion,
          },
          normalizedCapabilities: manifestCheck.normalizedCapabilities,
          clickstreamBatch: input.clickstreamBatch,
          transformed,
          metadata: input.metadata ?? {},
        };

        const auditChecksum = sha256Canonical({
          tenantId: principal.tenantId,
          connectorName: input.connectorName,
          targetSystem: input.targetSystem,
          abiVersion: effectiveAbiVersion,
          normalizedCapabilities: manifestCheck.normalizedCapabilities,
          r07Records: transformed.r07Records,
          r26Records: transformed.r26Records,
        });

        const item = await runtime.repos.f08.create({
          tenantId: principal.tenantId,
          idempotencyKey: idempKey,
          connectorName: input.connectorName,
          targetSystem: input.targetSystem,
          status: input.status,
          payloadJson,
          auditChecksum,
          syncedEvents: transformed.syncedEvents,
          version: 1,
          createdBy: principal.actorId,
          updatedBy: principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F08_FEATURE_CODE,
          entityId: item.id,
          actorId: principal.actorId,
          action: "CREATE_CLICKSTREAM_SYNC",
          amountCents: 0,
          payload: {
            connectorName: item.connectorName,
            targetSystem: item.targetSystem,
            abiVersion: effectiveAbiVersion,
            syncedEvents: item.syncedEvents,
            auditChecksum,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F08_EVENT_TYPE,
          source: F08_ROUTE_KEY,
          subject: item.id,
          tenantId: principal.tenantId,
          data: {
            action: "created",
            connectorId: item.id,
            connectorName: item.connectorName,
            targetSystem: item.targetSystem,
            abiVersion: effectiveAbiVersion,
            syncedEvents: item.syncedEvents,
            auditChecksum,
          },
          signingSecret: runtime.signingSecret,
        });

        const responseBody = {
          featureCode: F08_FEATURE_CODE,
          item,
          transformed,
          auditChecksum,
          event,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey: F08_ROUTE_KEY,
            idempKey,
            requestHash,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responseBody, 201);
      } catch (err) {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                err instanceof Error
                  ? err.message
                  : "Failed to create clickstream sync connector.",
            },
          },
          500,
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const bodyResult = await readJsonBody(req);
      if (!bodyResult.ok) {
        return bodyResult.response;
      }

      const requestedTenantId = extractBatch2TenantId(
        req,
        extractBodyTenantId(bodyResult.data),
      );
      const auth = await authorizeBatch2Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const parsed = f08UpdateSchema.safeParse(bodyResult.data);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid clickstream sync update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const idempKey = extractIdempotencyKey(req);
      const requestHash = sha256Canonical({
        id: input.id,
        expectedVersion: input.expectedVersion,
        connectorName: input.connectorName,
        targetSystem: input.targetSystem,
        status: input.status,
        abiVersion: input.abiVersion,
        manifest: input.manifest,
        clickstreamBatch: input.clickstreamBatch,
        metadata: input.metadata,
      });

      try {
        if (idempKey) {
          const existingIdemp = await runtime.repos.idempotency.find(
            principal.tenantId,
            F08_ROUTE_KEY,
            idempKey,
          );
          if (existingIdemp) {
            if (existingIdemp.requestHash !== requestHash) {
              return jsonResponse(
                {
                  error: {
                    code: "IDEMPOTENCY_CONFLICT",
                    message:
                      "Idempotency-Key already used with a different request payload.",
                  },
                },
                409,
              );
            }
            return jsonResponse(
              existingIdemp.responseJson,
              existingIdemp.responseCode,
              { "Idempotency-Replayed": "true" },
            );
          }
        }

        const existing = await runtime.repos.f08.findById(
          principal.tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message:
                  "Clickstream sync connector not found in tenant scope.",
              },
            },
            404,
          );
        }

        const prevPayload = parseStoredPayload(existing.payloadJson);
        const nextConnectorName = input.connectorName ?? existing.connectorName;
        const nextTargetSystem = (input.targetSystem ??
          existing.targetSystem) as F08TargetSystem;
        const nextStatus = input.status ?? existing.status;

        const nextManifest: F08ConnectorManifest = input.manifest ??
          prevPayload.manifest ?? {
            manifestId: existing.id,
            abiVersion: prevPayload.abiVersion ?? "v2",
            capabilities: prevPayload.normalizedCapabilities ?? [
              "clickstream.read",
            ],
            batchWindowMs: 1000,
          };

        const nextAbiVersion: F08AbiVersion =
          input.abiVersion ??
          input.manifest?.abiVersion ??
          prevPayload.abiVersion ??
          "v2";

        const manifestCheck = validateConnectorManifest(
          nextManifest,
          nextTargetSystem,
        );
        if (!manifestCheck.valid) {
          return jsonResponse(
            {
              error: {
                code: "CAPABILITY_MANIFEST_REJECTED",
                message:
                  manifestCheck.error ||
                  "Connector manifest capability validation failed.",
                deniedCapabilities: manifestCheck.deniedCapabilities,
                missingCapabilities: manifestCheck.missingCapabilities,
              },
            },
            422,
          );
        }

        const nextBatch: F08ClickstreamEvent[] =
          input.clickstreamBatch ?? prevPayload.clickstreamBatch ?? [];

        const transformed = transformClickstreamBatch({
          tenantId: principal.tenantId,
          connectorName: nextConnectorName,
          targetSystem: nextTargetSystem,
          abiVersion: nextAbiVersion,
          batch: nextBatch,
        });

        const nextPayload: StoredF08Payload = {
          abiVersion: nextAbiVersion,
          manifest: {
            ...nextManifest,
            abiVersion: nextAbiVersion,
          },
          normalizedCapabilities: manifestCheck.normalizedCapabilities,
          clickstreamBatch: nextBatch,
          transformed,
          metadata: input.metadata ?? prevPayload.metadata ?? {},
        };

        const auditChecksum = sha256Canonical({
          tenantId: principal.tenantId,
          connectorName: nextConnectorName,
          targetSystem: nextTargetSystem,
          abiVersion: nextAbiVersion,
          normalizedCapabilities: manifestCheck.normalizedCapabilities,
          r07Records: transformed.r07Records,
          r26Records: transformed.r26Records,
        });

        const item = await runtime.repos.f08.updateOptimistic({
          tenantId: principal.tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            connectorName: nextConnectorName,
            targetSystem: nextTargetSystem,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            syncedEvents: transformed.syncedEvents,
            updatedBy: principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F08_FEATURE_CODE,
          entityId: item.id,
          actorId: principal.actorId,
          action: "UPDATE_CLICKSTREAM_SYNC",
          amountCents: 0,
          payload: {
            connectorName: item.connectorName,
            targetSystem: item.targetSystem,
            abiVersion: nextAbiVersion,
            syncedEvents: item.syncedEvents,
            auditChecksum,
            version: item.version,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F08_EVENT_TYPE,
          source: F08_ROUTE_KEY,
          subject: item.id,
          tenantId: principal.tenantId,
          data: {
            action: "updated",
            connectorId: item.id,
            connectorName: item.connectorName,
            targetSystem: item.targetSystem,
            abiVersion: nextAbiVersion,
            syncedEvents: item.syncedEvents,
            auditChecksum,
            version: item.version,
          },
          signingSecret: runtime.signingSecret,
        });

        const responseBody = {
          featureCode: F08_FEATURE_CODE,
          item,
          transformed,
          auditChecksum,
          event,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey: F08_ROUTE_KEY,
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
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: err.message,
              },
            },
            409,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: err.message,
              },
            },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                err instanceof Error
                  ? err.message
                  : "Failed to update clickstream sync connector.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const url = new URL(req.url);
      let bodyData: unknown = null;
      const contentType = req.headers.get("content-type") || "";
      if (contentType.toLowerCase().includes("application/json")) {
        try {
          bodyData = await req.json();
        } catch {
          bodyData = null;
        }
      }

      const requestedTenantId = extractBatch2TenantId(
        req,
        extractBodyTenantId(bodyData),
      );
      const auth = await authorizeBatch2Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const bodyId =
        bodyData &&
        typeof bodyData === "object" &&
        !Array.isArray(bodyData) &&
        typeof (bodyData as Record<string, unknown>).id === "string"
          ? ((bodyData as Record<string, unknown>).id as string).trim()
          : "";
      const id = (url.searchParams.get("id")?.trim() || bodyId).trim();

      if (!id) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Connector id is required for deletion.",
            },
          },
          400,
        );
      }

      try {
        const deleted = await runtime.repos.f08.deleteById(
          principal.tenantId,
          id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message:
                  "Clickstream sync connector not found in tenant scope.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F08_FEATURE_CODE,
          entityId: id,
          actorId: principal.actorId,
          action: "DELETE_CLICKSTREAM_SYNC",
          amountCents: 0,
          payload: { id },
        });

        const event = buildCloudEventEnvelope({
          type: F08_EVENT_TYPE,
          source: F08_ROUTE_KEY,
          subject: id,
          tenantId: principal.tenantId,
          data: {
            action: "deleted",
            connectorId: id,
          },
          signingSecret: runtime.signingSecret,
        });

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(
          {
            featureCode: F08_FEATURE_CODE,
            deleted: true,
            id,
            event,
          },
          200,
        );
      } catch (err) {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                err instanceof Error
                  ? err.message
                  : "Failed to delete clickstream sync connector.",
            },
          },
          500,
        );
      }
    },
  };
}
