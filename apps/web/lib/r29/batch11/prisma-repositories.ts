import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F51EdgeAbTestingRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  experimentKey: string;
  controlUrl: string;
  variantUrl: string;
  trafficSplitBps: number;
  srmAlerted: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F52RevenueWebhooksRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  eventKey: string;
  processor: string;
  eventType: string;
  currency: string;
  netAmountCents: number;
  clawbackCents: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F53PromoCodeAttributionRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  promoCode: string;
  partnerId: string;
  platform: string;
  velocityCapRpm: number;
  leakAlerted: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F54ConversionApiCapiRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  pipelineKey: string;
  provider: string;
  pixelId: string;
  emqScore: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F55LinkInBioMicrositesRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  micrositeSlug: string;
  cnameHost: string;
  themeTokenId: string;
  safetyVerified: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch11PrismaClientLike {
  bitlishortenerEdgeAbTestingF51: PrismaDelegateLike<F51EdgeAbTestingRow>;
  bitlishortenerRevenueWebhooksF52: PrismaDelegateLike<F52RevenueWebhooksRow>;
  bitlishortenerPromoCodeAttributionF53: PrismaDelegateLike<F53PromoCodeAttributionRow>;
  bitlishortenerConversionApiCapiF54: PrismaDelegateLike<F54ConversionApiCapiRow>;
  bitlishortenerLinkInBioMicrositesF55: PrismaDelegateLike<F55LinkInBioMicrositesRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch11Repositories {
  f51AbTesting: PrismaTenantStateRepository<F51EdgeAbTestingRow>;
  f52RevenueWebhooks: PrismaTenantStateRepository<F52RevenueWebhooksRow>;
  f53PromoCodes: PrismaTenantStateRepository<F53PromoCodeAttributionRow>;
  f54Capi: PrismaTenantStateRepository<F54ConversionApiCapiRow>;
  f55LinkInBio: PrismaTenantStateRepository<F55LinkInBioMicrositesRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch11Repositories(
  prismaClient: R29Batch11PrismaClientLike,
): R29Batch11Repositories {
  return {
    f51AbTesting: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerEdgeAbTestingF51,
    ),
    f52RevenueWebhooks: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerRevenueWebhooksF52,
    ),
    f53PromoCodes: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPromoCodeAttributionF53,
    ),
    f54Capi: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerConversionApiCapiF54,
    ),
    f55LinkInBio: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerLinkInBioMicrositesF55,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
