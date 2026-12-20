import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F46ClickFraudShieldRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  ruleKey: string;
  partnerId: string;
  anomalyScore: number;
  appealStatus: string;
  selfRefBlocked: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F47MultiTouchAttributionRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  modelKey: string;
  attributionModel: string;
  halfLifeHours: number;
  bayesianPrior: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F48PartnerDealRegRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  dealKey: string;
  partnerId: string;
  prospectDomainHash: string;
  dealValueCents: number;
  dealStage: string;
  ownerLockExpiresAt: Date;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F49VectorQrStudioRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  qrKey: string;
  destinationUrl: string;
  fgHex: string;
  bgHex: string;
  contrastRatio: number;
  watermarkFree: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F50SmartRoutingRulesRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  rulesetKey: string;
  defaultUrl: string;
  dagVerified: boolean;
  ipStorageMode: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch10PrismaClientLike {
  bitlishortenerClickFraudShieldF46: PrismaDelegateLike<F46ClickFraudShieldRow>;
  bitlishortenerMultiTouchAttributionF47: PrismaDelegateLike<F47MultiTouchAttributionRow>;
  bitlishortenerPartnerDealRegF48: PrismaDelegateLike<F48PartnerDealRegRow>;
  bitlishortenerVectorQrStudioF49: PrismaDelegateLike<F49VectorQrStudioRow>;
  bitlishortenerSmartRoutingRulesF50: PrismaDelegateLike<F50SmartRoutingRulesRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch10Repositories {
  f46FraudShield: PrismaTenantStateRepository<F46ClickFraudShieldRow>;
  f47MultiTouch: PrismaTenantStateRepository<F47MultiTouchAttributionRow>;
  f48DealReg: PrismaTenantStateRepository<F48PartnerDealRegRow>;
  f49VectorQr: PrismaTenantStateRepository<F49VectorQrStudioRow>;
  f50SmartRouting: PrismaTenantStateRepository<F50SmartRoutingRulesRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch10Repositories(
  prismaClient: R29Batch10PrismaClientLike,
): R29Batch10Repositories {
  return {
    f46FraudShield: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerClickFraudShieldF46,
    ),
    f47MultiTouch: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerMultiTouchAttributionF47,
    ),
    f48DealReg: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPartnerDealRegF48,
    ),
    f49VectorQr: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerVectorQrStudioF49,
    ),
    f50SmartRouting: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerSmartRoutingRulesF50,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
