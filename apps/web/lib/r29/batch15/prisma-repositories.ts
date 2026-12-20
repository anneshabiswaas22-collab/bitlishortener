import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F71SmsCarrierShorteningRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  domainKey: string;
  carrierDomain: string;
  dltTemplateId: string | null;
  tenDlcCampaignId: string | null;
  deliveryRatePct: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F72PartnerLeaderboardRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  boardKey: string;
  period: string;
  bountyPoolCents: number;
  verifiedSalesOnly: boolean;
  anonymizeAliases: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F73SovereignPackRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  releaseKey: string;
  helmChartVersion: string;
  complianceProfile: string;
  manifestSha256: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F74SubAffiliateNetworkRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  networkKey: string;
  parentPartnerId: string;
  childPartnerId: string;
  parentSplitBps: number;
  childSplitBps: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F75DarkSocialAttributionRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  signalKey: string;
  channelSource: string;
  attributedCents: number;
  confidenceScore: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch15PrismaClientLike {
  bitlishortenerSmsCarrierShorteningF71: PrismaDelegateLike<F71SmsCarrierShorteningRow>;
  bitlishortenerPartnerLeaderboardF72: PrismaDelegateLike<F72PartnerLeaderboardRow>;
  bitlishortenerSovereignPackF73: PrismaDelegateLike<F73SovereignPackRow>;
  bitlishortenerSubAffiliateNetworkF74: PrismaDelegateLike<F74SubAffiliateNetworkRow>;
  bitlishortenerDarkSocialAttributionF75: PrismaDelegateLike<F75DarkSocialAttributionRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch15Repositories {
  f71SmsCarrierShortening: PrismaTenantStateRepository<F71SmsCarrierShorteningRow>;
  f72PartnerLeaderboard: PrismaTenantStateRepository<F72PartnerLeaderboardRow>;
  f73SovereignPack: PrismaTenantStateRepository<F73SovereignPackRow>;
  f74SubAffiliateNetwork: PrismaTenantStateRepository<F74SubAffiliateNetworkRow>;
  f75DarkSocialAttribution: PrismaTenantStateRepository<F75DarkSocialAttributionRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch15Repositories(
  prismaClient: R29Batch15PrismaClientLike,
): R29Batch15Repositories {
  return {
    f71SmsCarrierShortening: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerSmsCarrierShorteningF71,
    ),
    f72PartnerLeaderboard: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPartnerLeaderboardF72,
    ),
    f73SovereignPack: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerSovereignPackF73,
    ),
    f74SubAffiliateNetwork: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerSubAffiliateNetworkF74,
    ),
    f75DarkSocialAttribution: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerDarkSocialAttributionF75,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
