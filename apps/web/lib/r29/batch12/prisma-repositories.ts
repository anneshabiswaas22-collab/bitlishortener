import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F56PhishingBrandGuardRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  scanKey: string;
  targetUrl: string;
  riskScore: number;
  verdict: string;
  allowlisted: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F57CommissionRulesRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  ruleKey: string;
  ruleType: string;
  baseRateBps: number;
  recurringMonths: number;
  snapshotHash: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F58WhitelabelPortalRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  customDomain: string;
  sslCaPrimary: string;
  sslCaFallback: string;
  zeroBranding: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F59BulkLinkQrFactoryRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  batchKey: string;
  rowCount: number;
  lazyHydration: boolean;
  signedExportSig: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F60BiAttributionSyncRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  syncKey: string;
  destination: string;
  dedupedEvents: number;
  ltvCacRatio: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch12PrismaClientLike {
  bitlishortenerPhishingBrandGuardF56: PrismaDelegateLike<F56PhishingBrandGuardRow>;
  bitlishortenerCommissionRulesF57: PrismaDelegateLike<F57CommissionRulesRow>;
  bitlishortenerWhitelabelPortalF58: PrismaDelegateLike<F58WhitelabelPortalRow>;
  bitlishortenerBulkLinkQrFactoryF59: PrismaDelegateLike<F59BulkLinkQrFactoryRow>;
  bitlishortenerBiAttributionSyncF60: PrismaDelegateLike<F60BiAttributionSyncRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch12Repositories {
  f56PhishingGuard: PrismaTenantStateRepository<F56PhishingBrandGuardRow>;
  f57CommissionRules: PrismaTenantStateRepository<F57CommissionRulesRow>;
  f58WhitelabelPortal: PrismaTenantStateRepository<F58WhitelabelPortalRow>;
  f59BulkFactory: PrismaTenantStateRepository<F59BulkLinkQrFactoryRow>;
  f60BiSync: PrismaTenantStateRepository<F60BiAttributionSyncRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch12Repositories(
  prismaClient: R29Batch12PrismaClientLike,
): R29Batch12Repositories {
  return {
    f56PhishingGuard: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPhishingBrandGuardF56,
    ),
    f57CommissionRules: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCommissionRulesF57,
    ),
    f58WhitelabelPortal: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerWhitelabelPortalF58,
    ),
    f59BulkFactory: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerBulkLinkQrFactoryF59,
    ),
    f60BiSync: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerBiAttributionSyncF60,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
