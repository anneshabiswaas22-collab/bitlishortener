import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { R29Batch4Runtime } from "@/lib/r29/batch4/composition-root";
import type { F17StoragePartitionRow } from "@/lib/r29/batch4/prisma-repositories";
import { EntityNotFoundError } from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  canonicalJson,
  sha256Canonical,
  type CloudEventEnvelope,
} from "@/lib/r29/shared/resilience";

export const F17_FEATURE_CODE = "R29-F17";
export const F17_ROUTE_KEY =
  "/api/v2/bitlishortener/postgres-object-store-partitioning-backup";
export const F17_EVENT_TYPE =
  "com.meridian.r29.postgres_object_store_partitioning_backup.v1";

export const storageTierSchema = z.enum(["hot", "warm", "cold", "archive"]);
export const partitionStrategySchema = z.enum(["range", "hash"]);
export const backupStateSchema = z.enum([
  "scheduled",
  "running",
  "verified",
  "restored",
  "failed",
]);
export const f17StatusSchema = z.enum(["active", "paused", "archived"]);

export type StorageTier = z.infer<typeof storageTierSchema>;
export type PartitionStrategy = z.infer<typeof partitionStrategySchema>;
export type BackupState = z.infer<typeof backupStateSchema>;
export type F17Status = z.infer<typeof f17StatusSchema>;

export const f17CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  partitionKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._:-]+$/),
  partitionStrategy: partitionStrategySchema.default("range"),
  partitionModulus: z.number().int().min(2).max(256).optional(),
  rangeStartIso: z.string().min(4).max(64).optional(),
  rangeEndIso: z.string().min(4).max(64).optional(),
  storageTier: storageTierSchema.default("hot"),
  backupState: backupStateSchema.default("scheduled"),
  retentionDays: z.number().int().min(1).max(3650).default(90),
  estimatedSizeGb: z.number().min(0).max(1_000_000).default(10),
  objectStoreBucket: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/)
    .default("meridian-r29-backups"),
  snapshotPayload: z.record(z.string(), z.unknown()).optional(),
  status: f17StatusSchema.default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f17PatchSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  storageTier: storageTierSchema.optional(),
  backupState: backupStateSchema.optional(),
  retentionDays: z.number().int().min(1).max(3650).optional(),
  estimatedSizeGb: z.number().min(0).max(1_000_000).optional(),
  providedChecksumSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
  status: f17StatusSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F17CreateInput = z.infer<typeof f17CreateSchema>;
export type F17PatchInput = z.infer<typeof f17PatchSchema>;

export class StorageDomainError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status: number,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "StorageDomainError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface PartitionPlan {
  strategy: PartitionStrategy;
  partitionKey: string;
  tableName: string;
  postgresClause: string;
  hashModulus?: number;
  hashRemainder?: number;
  rangeStartIso?: string;
  rangeEndIso?: string;
  objectStoreUri: string;
  lifecycleTier: StorageTier;
}

export interface RetentionPolicySummary {
  retentionDays: number;
  hotWindowDays: number;
  warmWindowDays: number;
  coldWindowDays: number;
  archiveWindowDays: number;
  archiveEligibleAfterDays: number;
  estimatedSizeGb: number;
  hotBaselineMonthlyCostUsd: number;
  tieredMonthlyCostUsd: number;
  estimatedMonthlySavingsUsd: number;
  estimatedSavingsPercent: number;
}

export interface F17EventData {
  id: string;
  partitionKey: string;
  storageTier: string;
  backupState: string;
  checksumSha256: string;
  status: string;
  version: number;
  action: "created" | "updated" | "deleted";
}

export interface CreateStoragePartitionResult {
  feature: string;
  item: F17StoragePartitionRow;
  partitionPlan: PartitionPlan;
  retentionPolicy: RetentionPolicySummary;
  event: CloudEventEnvelope<F17EventData>;
  idempotentReplay: boolean;
  responseCode: number;
  replayedPayload?: Record<string, unknown>;
}

export interface UpdateStoragePartitionResult {
  feature: string;
  item: F17StoragePartitionRow;
  retentionPolicy: RetentionPolicySummary;
  checksumVerified: boolean;
  event: CloudEventEnvelope<F17EventData>;
}

export interface DeleteStoragePartitionResult {
  feature: string;
  deleted: true;
  id: string;
  event: CloudEventEnvelope<F17EventData>;
}

const TIER_COST_USD_PER_GB_MONTH: Record<StorageTier, number> = {
  hot: 0.023,
  warm: 0.0125,
  cold: 0.004,
  archive: 0.00099,
};

const VALID_BACKUP_TRANSITIONS: Record<BackupState, readonly BackupState[]> = {
  scheduled: ["running", "failed"],
  running: ["verified", "restored", "failed"],
  verified: ["restored", "failed"],
  restored: [],
  failed: ["scheduled"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function sanitizeIdentifier(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 48);
}

export function isValidBackupStateTransition(
  currentState: string,
  nextState: string,
): boolean {
  if (currentState === nextState) {
    return true;
  }
  const parsedCurrent = backupStateSchema.safeParse(currentState);
  const parsedNext = backupStateSchema.safeParse(nextState);
  if (!parsedCurrent.success || !parsedNext.success) {
    return false;
  }
  return VALID_BACKUP_TRANSITIONS[parsedCurrent.data].includes(parsedNext.data);
}

export function computePartitionPlan(params: {
  tenantId: string;
  partitionKey: string;
  partitionStrategy: PartitionStrategy;
  storageTier: StorageTier;
  objectStoreBucket: string;
  partitionModulus?: number;
  rangeStartIso?: string;
  rangeEndIso?: string;
}): PartitionPlan {
  const safeSuffix = sanitizeIdentifier(params.partitionKey);
  const tableName = `r29_events_p_${safeSuffix}`;
  const objectStoreUri = `s3://${params.objectStoreBucket}/${params.tenantId}/${params.storageTier}/${params.partitionKey}`;

  if (params.partitionStrategy === "hash") {
    const hashModulus = params.partitionModulus ?? 16;
    const digest = createHash("sha256")
      .update(`${params.tenantId}:${params.partitionKey}`, "utf8")
      .digest();
    const hashValue = digest.readUInt32BE(0);
    const hashRemainder = hashValue % hashModulus;
    return {
      strategy: "hash",
      partitionKey: params.partitionKey,
      tableName,
      postgresClause: `FOR VALUES WITH (MODULUS ${hashModulus}, REMAINDER ${hashRemainder})`,
      hashModulus,
      hashRemainder,
      objectStoreUri,
      lifecycleTier: params.storageTier,
    };
  }

  if (params.rangeStartIso && params.rangeEndIso) {
    const startMs = Date.parse(params.rangeStartIso);
    const endMs = Date.parse(params.rangeEndIso);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs) {
      throw new StorageDomainError(
        "INVALID_PARTITION_RANGE",
        "rangeStartIso must be a valid ISO timestamp strictly earlier than rangeEndIso.",
        422,
      );
    }
  }

  const rangeStartIso = params.rangeStartIso ?? "2026-01-01T00:00:00.000Z";
  const rangeEndIso = params.rangeEndIso ?? "2027-01-01T00:00:00.000Z";

  return {
    strategy: "range",
    partitionKey: params.partitionKey,
    tableName,
    postgresClause: `FOR VALUES FROM ('${rangeStartIso}') TO ('${rangeEndIso}')`,
    rangeStartIso,
    rangeEndIso,
    objectStoreUri,
    lifecycleTier: params.storageTier,
  };
}

export function calculateRetentionPolicy(params: {
  retentionDays: number;
  storageTier: StorageTier;
  estimatedSizeGb: number;
}): RetentionPolicySummary {
  const retentionDays = Math.max(1, Math.floor(params.retentionDays));
  const hotWindowDays = Math.min(retentionDays, 7);
  const afterHot = Math.max(0, retentionDays - hotWindowDays);
  const warmWindowDays = Math.min(afterHot, 23);
  const afterWarm = Math.max(0, afterHot - warmWindowDays);
  const coldWindowDays = Math.min(afterWarm, 60);
  const archiveWindowDays = Math.max(0, afterWarm - coldWindowDays);
  const archiveEligibleAfterDays =
    hotWindowDays + warmWindowDays + coldWindowDays;

  const estimatedSizeGb = Math.max(0, params.estimatedSizeGb);
  const hotBaselineMonthlyCostUsd = round4(
    estimatedSizeGb * TIER_COST_USD_PER_GB_MONTH.hot,
  );
  const tieredMonthlyCostUsd = round4(
    estimatedSizeGb * TIER_COST_USD_PER_GB_MONTH[params.storageTier],
  );
  const estimatedMonthlySavingsUsd = round4(
    Math.max(0, hotBaselineMonthlyCostUsd - tieredMonthlyCostUsd),
  );
  const estimatedSavingsPercent =
    hotBaselineMonthlyCostUsd > 0
      ? round4((estimatedMonthlySavingsUsd / hotBaselineMonthlyCostUsd) * 100)
      : 0;

  return {
    retentionDays,
    hotWindowDays,
    warmWindowDays,
    coldWindowDays,
    archiveWindowDays,
    archiveEligibleAfterDays,
    estimatedSizeGb,
    hotBaselineMonthlyCostUsd,
    tieredMonthlyCostUsd,
    estimatedMonthlySavingsUsd,
    estimatedSavingsPercent,
  };
}

export function computeSnapshotChecksumSha256(params: {
  tenantId: string;
  partitionKey: string;
  partitionStrategy: PartitionStrategy;
  objectStoreBucket: string;
  snapshotPayload: Record<string, unknown>;
}): string {
  const canonical = canonicalJson({
    tenantId: params.tenantId,
    partitionKey: params.partitionKey,
    partitionStrategy: params.partitionStrategy,
    objectStoreBucket: params.objectStoreBucket,
    snapshotPayload: params.snapshotPayload,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function verifySnapshotChecksum(
  expectedHex: string,
  providedHex: string,
): boolean {
  const normalizedExpected = expectedHex.trim().toLowerCase();
  const normalizedProvided = providedHex.trim().toLowerCase();
  if (
    !/^[a-f0-9]{64}$/.test(normalizedExpected) ||
    !/^[a-f0-9]{64}$/.test(normalizedProvided)
  ) {
    return false;
  }
  const a = Buffer.from(normalizedExpected, "hex");
  const b = Buffer.from(normalizedProvided, "hex");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

export async function listStoragePartitions(params: {
  runtime: R29Batch4Runtime;
  tenantId: string;
  limit?: number;
}): Promise<F17StoragePartitionRow[]> {
  return params.runtime.repos.f17Storage.listByTenant(
    params.tenantId,
    params.limit,
  );
}

export async function createStoragePartition(params: {
  runtime: R29Batch4Runtime;
  tenantId: string;
  actorId: string;
  input: F17CreateInput;
  idempotencyKey?: string | null;
}): Promise<CreateStoragePartitionResult> {
  const { runtime, tenantId, actorId, input } = params;
  const idempotencyKey = params.idempotencyKey?.trim() || null;
  const requestHash = sha256Canonical(input);

  if (idempotencyKey) {
    const existingIdemp = await runtime.repos.idempotency.find(
      tenantId,
      F17_ROUTE_KEY,
      idempotencyKey,
    );
    if (existingIdemp) {
      if (existingIdemp.requestHash !== requestHash) {
        throw new StorageDomainError(
          "IDEMPOTENCY_CONFLICT",
          "Idempotency-Key already used with a different payload.",
          409,
        );
      }
      const replayedPayload = isRecord(existingIdemp.responseJson)
        ? existingIdemp.responseJson
        : {};
      return {
        feature: F17_FEATURE_CODE,
        item: replayedPayload.item as F17StoragePartitionRow,
        partitionPlan: replayedPayload.partitionPlan as PartitionPlan,
        retentionPolicy:
          replayedPayload.retentionPolicy as RetentionPolicySummary,
        event: replayedPayload.event as CloudEventEnvelope<F17EventData>,
        idempotentReplay: true,
        responseCode: existingIdemp.responseCode,
        replayedPayload,
      };
    }
  }

  const partitionPlan = computePartitionPlan({
    tenantId,
    partitionKey: input.partitionKey,
    partitionStrategy: input.partitionStrategy,
    storageTier: input.storageTier,
    objectStoreBucket: input.objectStoreBucket,
    partitionModulus: input.partitionModulus,
    rangeStartIso: input.rangeStartIso,
    rangeEndIso: input.rangeEndIso,
  });

  const retentionPolicy = calculateRetentionPolicy({
    retentionDays: input.retentionDays,
    storageTier: input.storageTier,
    estimatedSizeGb: input.estimatedSizeGb,
  });

  const snapshotPayload = input.snapshotPayload ?? {};
  const checksumSha256 = computeSnapshotChecksumSha256({
    tenantId,
    partitionKey: input.partitionKey,
    partitionStrategy: input.partitionStrategy,
    objectStoreBucket: input.objectStoreBucket,
    snapshotPayload,
  });

  const auditChecksum = sha256Canonical({
    tenantId,
    partitionKey: input.partitionKey,
    storageTier: input.storageTier,
    backupState: input.backupState,
    checksumSha256,
    status: input.status,
  });

  const created = await runtime.repos.f17Storage.create({
    tenantId,
    idempotencyKey,
    partitionKey: input.partitionKey,
    storageTier: input.storageTier,
    backupState: input.backupState,
    checksumSha256,
    status: input.status,
    payloadJson: {
      partitionPlan,
      retentionPolicy,
      objectStoreBucket: input.objectStoreBucket,
      partitionStrategy: input.partitionStrategy,
      snapshotPayload,
      checksumVerifiedAt: null,
      restoredAt: null,
      metadata: input.metadata ?? {},
    },
    auditChecksum,
    createdBy: actorId,
    updatedBy: actorId,
  });

  const event = buildCloudEventEnvelope<F17EventData>({
    type: F17_EVENT_TYPE,
    source: F17_ROUTE_KEY,
    subject: created.id,
    tenantId,
    data: {
      id: created.id,
      partitionKey: created.partitionKey,
      storageTier: created.storageTier,
      backupState: created.backupState,
      checksumSha256: created.checksumSha256,
      status: created.status,
      version: created.version,
      action: "created",
    },
    signingSecret: runtime.signingSecret,
  });

  await runtime.repos.auditLedger.append({
    tenantId,
    featureCode: F17_FEATURE_CODE,
    entityId: created.id,
    actorId,
    action: "CREATE_STORAGE_PARTITION",
    payload: {
      partitionKey: created.partitionKey,
      storageTier: created.storageTier,
      backupState: created.backupState,
      checksumSha256: created.checksumSha256,
      retentionDays: retentionPolicy.retentionDays,
      estimatedMonthlySavingsUsd: retentionPolicy.estimatedMonthlySavingsUsd,
    },
  });

  const responsePayload = {
    feature: F17_FEATURE_CODE,
    item: created,
    partitionPlan,
    retentionPolicy,
    event,
  };

  if (idempotencyKey) {
    await runtime.repos.idempotency.save({
      tenantId,
      routeKey: F17_ROUTE_KEY,
      idempKey: idempotencyKey,
      requestHash,
      responseCode: 201,
      responseJson: responsePayload,
    });
  }

  return {
    feature: F17_FEATURE_CODE,
    item: created,
    partitionPlan,
    retentionPolicy,
    event,
    idempotentReplay: false,
    responseCode: 201,
  };
}

export async function updateStoragePartition(params: {
  runtime: R29Batch4Runtime;
  tenantId: string;
  actorId: string;
  input: F17PatchInput;
}): Promise<UpdateStoragePartitionResult> {
  const { runtime, tenantId, actorId, input } = params;
  const existing = await runtime.repos.f17Storage.findById(tenantId, input.id);
  if (!existing) {
    throw new EntityNotFoundError("Storage partition record not found.");
  }

  const nextBackupState = input.backupState ?? existing.backupState;
  if (
    input.backupState &&
    !isValidBackupStateTransition(existing.backupState, input.backupState)
  ) {
    throw new StorageDomainError(
      "INVALID_BACKUP_STATE_TRANSITION",
      `Cannot transition backup state from ${existing.backupState} to ${input.backupState}.`,
      422,
    );
  }

  const existingPayload = isRecord(existing.payloadJson)
    ? existing.payloadJson
    : {};
  const existingPlan = isRecord(existingPayload.partitionPlan)
    ? existingPayload.partitionPlan
    : {};
  const existingRetention = isRecord(existingPayload.retentionPolicy)
    ? existingPayload.retentionPolicy
    : {};

  const storedStrategyParsed = partitionStrategySchema.safeParse(
    existingPayload.partitionStrategy ?? existingPlan.strategy,
  );
  const storedStrategy: PartitionStrategy = storedStrategyParsed.success
    ? storedStrategyParsed.data
    : "range";
  const storedBucket =
    typeof existingPayload.objectStoreBucket === "string"
      ? existingPayload.objectStoreBucket
      : "meridian-r29-backups";
  const storedSnapshotPayload = isRecord(existingPayload.snapshotPayload)
    ? existingPayload.snapshotPayload
    : {};

  let checksumVerified = false;
  if (input.backupState === "verified" || input.backupState === "restored") {
    const recomputedChecksum = computeSnapshotChecksumSha256({
      tenantId,
      partitionKey: existing.partitionKey,
      partitionStrategy: storedStrategy,
      objectStoreBucket: storedBucket,
      snapshotPayload: storedSnapshotPayload,
    });
    const storedIntact = verifySnapshotChecksum(
      recomputedChecksum,
      existing.checksumSha256,
    );
    if (!storedIntact) {
      throw new StorageDomainError(
        "CHECKSUM_TAMPER_DETECTED",
        "Stored backup snapshot checksum failed SHA-256 tamper verification.",
        422,
      );
    }
    if (input.providedChecksumSha256) {
      const providedMatch = verifySnapshotChecksum(
        existing.checksumSha256,
        input.providedChecksumSha256,
      );
      if (!providedMatch) {
        throw new StorageDomainError(
          "CHECKSUM_TAMPER_DETECTED",
          "Provided SHA-256 checksum does not match stored backup snapshot.",
          422,
        );
      }
    }
    checksumVerified = true;
  }

  const parsedTier = storageTierSchema.safeParse(
    input.storageTier ?? existing.storageTier,
  );
  const nextStorageTier: StorageTier = parsedTier.success
    ? parsedTier.data
    : "hot";
  const nextRetentionDays =
    input.retentionDays ??
    (typeof existingRetention.retentionDays === "number"
      ? existingRetention.retentionDays
      : 90);
  const nextEstimatedSizeGb =
    input.estimatedSizeGb ??
    (typeof existingRetention.estimatedSizeGb === "number"
      ? existingRetention.estimatedSizeGb
      : 10);

  const retentionPolicy = calculateRetentionPolicy({
    retentionDays: nextRetentionDays,
    storageTier: nextStorageTier,
    estimatedSizeGb: nextEstimatedSizeGb,
  });

  const nextStatus = input.status ?? existing.status;
  const nowIso = new Date().toISOString();
  const nextPayloadJson: Record<string, unknown> = {
    ...existingPayload,
    partitionPlan: {
      ...existingPlan,
      lifecycleTier: nextStorageTier,
      objectStoreUri: `s3://${storedBucket}/${tenantId}/${nextStorageTier}/${existing.partitionKey}`,
    },
    retentionPolicy,
    checksumVerifiedAt:
      input.backupState === "verified"
        ? nowIso
        : (existingPayload.checksumVerifiedAt ?? null),
    restoredAt:
      input.backupState === "restored"
        ? nowIso
        : (existingPayload.restoredAt ?? null),
    metadata: input.metadata
      ? {
          ...(isRecord(existingPayload.metadata)
            ? existingPayload.metadata
            : {}),
          ...input.metadata,
        }
      : (existingPayload.metadata ?? {}),
  };

  const updated = await runtime.repos.f17Storage.updateOptimistic({
    tenantId,
    id: input.id,
    expectedVersion: input.expectedVersion,
    data: {
      storageTier: nextStorageTier,
      backupState: nextBackupState,
      status: nextStatus,
      payloadJson: nextPayloadJson,
      updatedBy: actorId,
      auditChecksum: sha256Canonical({
        id: input.id,
        storageTier: nextStorageTier,
        backupState: nextBackupState,
        checksumSha256: existing.checksumSha256,
        status: nextStatus,
        version: input.expectedVersion + 1,
      }),
    },
  });

  const event = buildCloudEventEnvelope<F17EventData>({
    type: F17_EVENT_TYPE,
    source: F17_ROUTE_KEY,
    subject: updated.id,
    tenantId,
    data: {
      id: updated.id,
      partitionKey: updated.partitionKey,
      storageTier: updated.storageTier,
      backupState: updated.backupState,
      checksumSha256: updated.checksumSha256,
      status: updated.status,
      version: updated.version,
      action: "updated",
    },
    signingSecret: runtime.signingSecret,
  });

  await runtime.repos.auditLedger.append({
    tenantId,
    featureCode: F17_FEATURE_CODE,
    entityId: updated.id,
    actorId,
    action: "UPDATE_STORAGE_PARTITION",
    payload: {
      storageTier: updated.storageTier,
      backupState: updated.backupState,
      checksumVerified,
      status: updated.status,
      version: updated.version,
    },
  });

  return {
    feature: F17_FEATURE_CODE,
    item: updated,
    retentionPolicy,
    checksumVerified,
    event,
  };
}

export async function deleteStoragePartition(params: {
  runtime: R29Batch4Runtime;
  tenantId: string;
  actorId: string;
  id: string;
}): Promise<DeleteStoragePartitionResult> {
  const { runtime, tenantId, actorId, id } = params;
  const existing = await runtime.repos.f17Storage.findById(tenantId, id);
  if (!existing) {
    throw new EntityNotFoundError("Storage partition record not found.");
  }

  const deleted = await runtime.repos.f17Storage.deleteById(tenantId, id);
  if (!deleted) {
    throw new EntityNotFoundError("Storage partition record not found.");
  }

  const event = buildCloudEventEnvelope<F17EventData>({
    type: F17_EVENT_TYPE,
    source: F17_ROUTE_KEY,
    subject: id,
    tenantId,
    data: {
      id,
      partitionKey: existing.partitionKey,
      storageTier: existing.storageTier,
      backupState: existing.backupState,
      checksumSha256: existing.checksumSha256,
      status: "deleted",
      version: existing.version,
      action: "deleted",
    },
    signingSecret: runtime.signingSecret,
  });

  await runtime.repos.auditLedger.append({
    tenantId,
    featureCode: F17_FEATURE_CODE,
    entityId: id,
    actorId,
    action: "DELETE_STORAGE_PARTITION",
    payload: {
      partitionKey: existing.partitionKey,
      deleted: true,
    },
  });

  return {
    feature: F17_FEATURE_CODE,
    deleted: true,
    id,
    event,
  };
}
