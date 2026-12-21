import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F66PortfolioImportRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  importJobKey: string;
  sourcePlatform: string;
  totalLinks: number;
  conflictCount: number;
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

export interface F67AffiliateMarketplaceRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  programKey: string;
  nicheTag: string;
  verifiedGmvCents: number;
  minPayoutRating: number;
  optInEnabled: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F68AgencyWorkspacesRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  agencyKey: string;
  clientCount: number;
  billingTier: string;
  monthlyCents: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F69OgPreviewCardsRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  cardKey: string;
  title: string;
  ogVersion: number;
  cdnUrl: string;
  digestSha256: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F70McpServerOpsRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  toolPolicyKey: string;
  allowedScopes: string;
  maxCallsPerMin: number;
  attestationSig: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch14PrismaClientLike {
  bitlishortenerPortfolioImportF66: PrismaDelegateLike<F66PortfolioImportRow>;
  bitlishortenerAffiliateMarketplaceF67: PrismaDelegateLike<F67AffiliateMarketplaceRow>;
  bitlishortenerAgencyWorkspacesF68: PrismaDelegateLike<F68AgencyWorkspacesRow>;
  bitlishortenerOgPreviewCardsF69: PrismaDelegateLike<F69OgPreviewCardsRow>;
  bitlishortenerMcpServerOpsF70: PrismaDelegateLike<F70McpServerOpsRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch14Repositories {
  f66PortfolioImport: PrismaTenantStateRepository<F66PortfolioImportRow>;
  f67AffiliateMarketplace: PrismaTenantStateRepository<F67AffiliateMarketplaceRow>;
  f68AgencyWorkspaces: PrismaTenantStateRepository<F68AgencyWorkspacesRow>;
  f69OgPreviewCards: PrismaTenantStateRepository<F69OgPreviewCardsRow>;
  f70McpServerOps: PrismaTenantStateRepository<F70McpServerOpsRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch14Repositories(
  prismaClient: R29Batch14PrismaClientLike,
): R29Batch14Repositories {
  return {
    f66PortfolioImport: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPortfolioImportF66,
    ),
    f67AffiliateMarketplace: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerAffiliateMarketplaceF67,
    ),
    f68AgencyWorkspaces: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerAgencyWorkspacesF68,
    ),
    f69OgPreviewCards: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerOgPreviewCardsF69,
    ),
    f70McpServerOps: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerMcpServerOpsF70,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
