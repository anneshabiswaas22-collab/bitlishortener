import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F76PartnerChurnScorerRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  partnerScoreKey: string;
  partnerId: string;
  churnRiskScore: number;
  potentialScore: number;
  riskBand: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F77MeteredAttributionApiRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  meterKey: string;
  planTier: string;
  includedUnits: number;
  consumedUnits: number;
  overageCents: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F78CommissionReconcileRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  reconcileKey: string;
  periodKey: string;
  expectedTotalCents: number;
  settledTotalCents: number;
  discrepancyCents: number;
  ledgerChainHash: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F79OpenWeightMlEvalRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  evalRunKey: string;
  taskDomain: string;
  modelId: string;
  f1Score: number;
  p95LatencyMs: number;
  artifactSha256: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F80AutonomousNlExecRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  executionKey: string;
  intentCategory: string;
  requiresApproval: boolean;
  planDigestSha256: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch16PrismaClientLike {
  bitlishortenerPartnerChurnScorerF76: PrismaDelegateLike<F76PartnerChurnScorerRow>;
  bitlishortenerMeteredAttributionApiF77: PrismaDelegateLike<F77MeteredAttributionApiRow>;
  bitlishortenerCommissionReconcileF78: PrismaDelegateLike<F78CommissionReconcileRow>;
  bitlishortenerOpenWeightMlEvalF79: PrismaDelegateLike<F79OpenWeightMlEvalRow>;
  bitlishortenerAutonomousNlExecF80: PrismaDelegateLike<F80AutonomousNlExecRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch16Repositories {
  f76PartnerChurnScorer: PrismaTenantStateRepository<F76PartnerChurnScorerRow>;
  f77MeteredAttributionApi: PrismaTenantStateRepository<F77MeteredAttributionApiRow>;
  f78CommissionReconcile: PrismaTenantStateRepository<F78CommissionReconcileRow>;
  f79OpenWeightMlEval: PrismaTenantStateRepository<F79OpenWeightMlEvalRow>;
  f80AutonomousNlExec: PrismaTenantStateRepository<F80AutonomousNlExecRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch16Repositories(
  prismaClient: R29Batch16PrismaClientLike,
): R29Batch16Repositories {
  return {
    f76PartnerChurnScorer: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPartnerChurnScorerF76,
    ),
    f77MeteredAttributionApi: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerMeteredAttributionApiF77,
    ),
    f78CommissionReconcile: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCommissionReconcileF78,
    ),
    f79OpenWeightMlEval: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerOpenWeightMlEvalF79,
    ),
    f80AutonomousNlExec: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerAutonomousNlExecF80,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
