import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F61PartnerOnboardingRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  sequenceKey: string;
  channel: string;
  stepCount: number;
  gdprOptOutToken: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F62LinkRotMonitorRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  monitorKey: string;
  primaryUrl: string;
  fallbackUrl: string;
  lastHttpStatus: number;
  rerouted: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F63UtmGovernanceRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  policyKey: string;
  allowedSources: string;
  lowercaseForce: boolean;
  cleanRatePct: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F64PartnerAssetKitRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  kitKey: string;
  kitVersion: string;
  assetCount: number;
  bundleSha256: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F65GatedLinksRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  linkKey: string;
  passwordHash: string;
  clickCap: number;
  allowedCountries: string;
  expiresAtIso: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch13PrismaClientLike {
  bitlishortenerPartnerOnboardingF61: PrismaDelegateLike<F61PartnerOnboardingRow>;
  bitlishortenerLinkRotMonitorF62: PrismaDelegateLike<F62LinkRotMonitorRow>;
  bitlishortenerUtmGovernanceF63: PrismaDelegateLike<F63UtmGovernanceRow>;
  bitlishortenerPartnerAssetKitF64: PrismaDelegateLike<F64PartnerAssetKitRow>;
  bitlishortenerGatedLinksF65: PrismaDelegateLike<F65GatedLinksRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch13Repositories {
  f61Onboarding: PrismaTenantStateRepository<F61PartnerOnboardingRow>;
  f62LinkRot: PrismaTenantStateRepository<F62LinkRotMonitorRow>;
  f63UtmGovernance: PrismaTenantStateRepository<F63UtmGovernanceRow>;
  f64AssetKit: PrismaTenantStateRepository<F64PartnerAssetKitRow>;
  f65GatedLinks: PrismaTenantStateRepository<F65GatedLinksRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch13Repositories(
  prismaClient: R29Batch13PrismaClientLike,
): R29Batch13Repositories {
  return {
    f61Onboarding: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPartnerOnboardingF61,
    ),
    f62LinkRot: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerLinkRotMonitorF62,
    ),
    f63UtmGovernance: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerUtmGovernanceF63,
    ),
    f64AssetKit: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPartnerAssetKitF64,
    ),
    f65GatedLinks: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerGatedLinksF65,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
