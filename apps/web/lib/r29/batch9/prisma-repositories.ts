import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F41AnycastEdgeCacheRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  routeKey: string;
  originUrl: string;
  popRegion: string;
  rttBudgetMs: number;
  swrTtlSeconds: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F42FirstPartyAttributionSdkRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  sdkKey: string;
  cnameHost: string;
  consentMode: string;
  probabilisticFallback: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F43ZeroGmvPartnerPortalRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  partnerSlug: string;
  portalDomain: string;
  kycStatus: string;
  fairUseTier: string;
  gmvTaxBps: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F44AutomatedPayoutsTaxRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  payoutKey: string;
  partnerId: string;
  taxFormType: string;
  payoutRail: string;
  currency: string;
  amountCents: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F45DeferredDeepLinksRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  appKey: string;
  iosBundleId: string;
  androidPackage: string;
  skadNetworkId: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch9PrismaClientLike {
  bitlishortenerAnycastEdgeCacheF41: PrismaDelegateLike<F41AnycastEdgeCacheRow>;
  bitlishortenerFirstPartyAttributionSdkF42: PrismaDelegateLike<F42FirstPartyAttributionSdkRow>;
  bitlishortenerZeroGmvPartnerPortalF43: PrismaDelegateLike<F43ZeroGmvPartnerPortalRow>;
  bitlishortenerAutomatedPayoutsTaxF44: PrismaDelegateLike<F44AutomatedPayoutsTaxRow>;
  bitlishortenerDeferredDeepLinksF45: PrismaDelegateLike<F45DeferredDeepLinksRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch9Repositories {
  f41Anycast: PrismaTenantStateRepository<F41AnycastEdgeCacheRow>;
  f42FirstPartySdk: PrismaTenantStateRepository<F42FirstPartyAttributionSdkRow>;
  f43PartnerPortal: PrismaTenantStateRepository<F43ZeroGmvPartnerPortalRow>;
  f44PayoutsTax: PrismaTenantStateRepository<F44AutomatedPayoutsTaxRow>;
  f45DeferredDeepLinks: PrismaTenantStateRepository<F45DeferredDeepLinksRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch9Repositories(
  prismaClient: R29Batch9PrismaClientLike,
): R29Batch9Repositories {
  return {
    f41Anycast: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerAnycastEdgeCacheF41,
    ),
    f42FirstPartySdk: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerFirstPartyAttributionSdkF42,
    ),
    f43PartnerPortal: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerZeroGmvPartnerPortalF43,
    ),
    f44PayoutsTax: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerAutomatedPayoutsTaxF44,
    ),
    f45DeferredDeepLinks: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerDeferredDeepLinksF45,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
