import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F11TelemetrySloRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  windowName: string;
  serviceName: string;
  sampleRate: number;
  errorBudgetPct: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F12McpInvocationRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  toolName: string;
  approvalState: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F13OutboxRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  eventType: string;
  targetWorkflow: string;
  deliveryState: string;
  retryCount: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F14SearchCheckpointRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  indexName: string;
  cursorToken: string;
  indexedDocs: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F15CiSnapshotRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  suiteName: string;
  gateVerdict: string;
  driftCount: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch3PrismaClientLike {
  bitlishortenerTelemetrySloWindowsF11: PrismaDelegateLike<F11TelemetrySloRow>;
  bitlishortenerMcpToolInvocationsF12: PrismaDelegateLike<F12McpInvocationRow>;
  bitlishortenerCloudeventsOutboxF13: PrismaDelegateLike<F13OutboxRow>;
  bitlishortenerSearchSyncCheckpointsF14: PrismaDelegateLike<F14SearchCheckpointRow>;
  bitlishortenerCiQualitySnapshotsF15: PrismaDelegateLike<F15CiSnapshotRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch3Repositories {
  f11Telemetry: PrismaTenantStateRepository<F11TelemetrySloRow>;
  f12Mcp: PrismaTenantStateRepository<F12McpInvocationRow>;
  f13Outbox: PrismaTenantStateRepository<F13OutboxRow>;
  f14Search: PrismaTenantStateRepository<F14SearchCheckpointRow>;
  f15Ci: PrismaTenantStateRepository<F15CiSnapshotRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch3Repositories(
  prismaClient: R29Batch3PrismaClientLike,
): R29Batch3Repositories {
  return {
    f11Telemetry: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerTelemetrySloWindowsF11,
    ),
    f12Mcp: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerMcpToolInvocationsF12,
    ),
    f13Outbox: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCloudeventsOutboxF13,
    ),
    f14Search: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerSearchSyncCheckpointsF14,
    ),
    f15Ci: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCiQualitySnapshotsF15,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
