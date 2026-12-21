import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F06StateRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  ruleName: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  lastLatencyMs: number;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F07StateRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  policyName: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  blockedCount: number;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F08StateRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  connectorName: string;
  targetSystem: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  syncedEvents: number;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F09RebacRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  namespace: string;
  objectId: string;
  relation: string;
  subjectId: string;
  decision: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F10AiTraceRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  routeName: string;
  selectedModel: string;
  dlpVerdict: string;
  estimatedCostUsd: number;
  latencyBudgetMs: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch2PrismaClientLike {
  bitlishortenerCoreF06State: PrismaDelegateLike<F06StateRow>;
  bitlishortenerCoreF07State: PrismaDelegateLike<F07StateRow>;
  bitlishortenerCoreF08State: PrismaDelegateLike<F08StateRow>;
  bitlishortenerReliabilityIncidentsF09: PrismaDelegateLike<F09RebacRow>;
  bitlishortenerAiRoutingTracesF10: PrismaDelegateLike<F10AiTraceRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch2Repositories {
  f06: PrismaTenantStateRepository<F06StateRow>;
  f07: PrismaTenantStateRepository<F07StateRow>;
  f08: PrismaTenantStateRepository<F08StateRow>;
  f09: PrismaTenantStateRepository<F09RebacRow>;
  f10: PrismaTenantStateRepository<F10AiTraceRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch2Repositories(
  prismaClient: R29Batch2PrismaClientLike,
): R29Batch2Repositories {
  return {
    f06: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCoreF06State,
    ),
    f07: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCoreF07State,
    ),
    f08: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCoreF08State,
    ),
    f09: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerReliabilityIncidentsF09,
    ),
    f10: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerAiRoutingTracesF10,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
