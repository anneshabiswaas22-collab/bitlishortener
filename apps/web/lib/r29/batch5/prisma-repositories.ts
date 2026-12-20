import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F21EdgeCacheRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  policyKey: string;
  routePattern: string;
  ttlSeconds: number;
  staleWhileRevalidate: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F22CrdtDocRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  docSlug: string;
  lamportClock: number;
  activePeers: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F23BiDashboardRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  dashboardSlug: string;
  embedMode: string;
  refreshSeconds: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F24PdfExportRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  reportSlug: string;
  templateName: string;
  renderState: string;
  contentSha256: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F25FeatureFlagRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  flagKey: string;
  rolloutPct: number;
  killSwitch: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch5PrismaClientLike {
  bitlishortenerEdgeCachePoliciesF21: PrismaDelegateLike<F21EdgeCacheRow>;
  bitlishortenerCrdtDocsF22: PrismaDelegateLike<F22CrdtDocRow>;
  bitlishortenerBiDashboardsF23: PrismaDelegateLike<F23BiDashboardRow>;
  bitlishortenerPdfExportsF24: PrismaDelegateLike<F24PdfExportRow>;
  bitlishortenerFeatureFlagsF25: PrismaDelegateLike<F25FeatureFlagRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch5Repositories {
  f21Cache: PrismaTenantStateRepository<F21EdgeCacheRow>;
  f22Crdt: PrismaTenantStateRepository<F22CrdtDocRow>;
  f23Bi: PrismaTenantStateRepository<F23BiDashboardRow>;
  f24Pdf: PrismaTenantStateRepository<F24PdfExportRow>;
  f25Flags: PrismaTenantStateRepository<F25FeatureFlagRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch5Repositories(
  prismaClient: R29Batch5PrismaClientLike,
): R29Batch5Repositories {
  return {
    f21Cache: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerEdgeCachePoliciesF21,
    ),
    f22Crdt: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCrdtDocsF22,
    ),
    f23Bi: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerBiDashboardsF23,
    ),
    f24Pdf: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerPdfExportsF24,
    ),
    f25Flags: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerFeatureFlagsF25,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
