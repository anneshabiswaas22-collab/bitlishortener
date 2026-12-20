import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F36RegionalShardRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  shardKey: string;
  homeRegion: string;
  replicationMode: string;
  ttfbBudgetMs: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F37FederationLinkRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  federationKey: string;
  partnerOrgId: string;
  handshakeState: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F38WebWorkspaceSessionRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  sessionKey: string;
  userId: string;
  shellVersion: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F39DesktopSyncStateRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  deviceId: string;
  lastSeq: number;
  airGappedMode: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F40PlatformBindingRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  bindingKey: string;
  platformId: string;
  bindingStatus: string;
  zedToken: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch8PrismaClientLike {
  bitlishortenerRegionalShardDirectoryF36: PrismaDelegateLike<F36RegionalShardRow>;
  bitlishortenerEcosystemFederationLinksF37: PrismaDelegateLike<F37FederationLinkRow>;
  bitlishortenerWebWorkspaceSessionsF38: PrismaDelegateLike<F38WebWorkspaceSessionRow>;
  bitlishortenerDesktopSyncStateF39: PrismaDelegateLike<F39DesktopSyncStateRow>;
  bitlishortenerPlatformIntegrationBindingsF40: PrismaDelegateLike<F40PlatformBindingRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch8Repositories {
  f36Region: PrismaTenantStateRepository<F36RegionalShardRow>;
  f37Federation: PrismaTenantStateRepository<F37FederationLinkRow>;
  f38Web: PrismaTenantStateRepository<F38WebWorkspaceSessionRow>;
  f39Desktop: PrismaTenantStateRepository<F39DesktopSyncStateRow>;
  f40Platform: PrismaTenantStateRepository<F40PlatformBindingRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch8Repositories(
  prismaClient: R29Batch8PrismaClientLike,
): R29Batch8Repositories {
  return {
    f36Region: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerRegionalShardDirectoryF36,
    ),
    f37Federation: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerEcosystemFederationLinksF37,
    ),
    f38Web: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerWebWorkspaceSessionsF38,
    ),
    f39Desktop: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerDesktopSyncStateF39,
    ),
    f40Platform: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPlatformIntegrationBindingsF40,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
