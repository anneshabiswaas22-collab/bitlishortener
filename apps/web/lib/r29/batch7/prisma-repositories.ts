import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F31SovereignReleaseRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  releaseKey: string;
  chartVersion: string;
  airGapped: boolean;
  reconcileState: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F32InstalledExtensionRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  pluginKey: string;
  hookEvent: string;
  sandboxTier: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F33I18nBundleRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  bundleKey: string;
  locale: string;
  direction: string;
  regionCode: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F34MobileSyncCursorRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  deviceKey: string;
  cursorSeq: number;
  pushEnabled: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F35AutonomousAgentRunRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  runKey: string;
  domainScope: string;
  runState: string;
  maxSteps: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch7PrismaClientLike {
  bitlishortenerDeploymentReleaseMetaF31: PrismaDelegateLike<F31SovereignReleaseRow>;
  bitlishortenerInstalledExtensionsF32: PrismaDelegateLike<F32InstalledExtensionRow>;
  bitlishortenerI18nOverrideBundlesF33: PrismaDelegateLike<F33I18nBundleRow>;
  bitlishortenerMobileSyncCursorsF34: PrismaDelegateLike<F34MobileSyncCursorRow>;
  bitlishortenerAutonomousAgentRunsF35: PrismaDelegateLike<F35AutonomousAgentRunRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch7Repositories {
  f31Deploy: PrismaTenantStateRepository<F31SovereignReleaseRow>;
  f32Plugins: PrismaTenantStateRepository<F32InstalledExtensionRow>;
  f33I18n: PrismaTenantStateRepository<F33I18nBundleRow>;
  f34Pwa: PrismaTenantStateRepository<F34MobileSyncCursorRow>;
  f35Agent: PrismaTenantStateRepository<F35AutonomousAgentRunRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch7Repositories(
  prismaClient: R29Batch7PrismaClientLike,
): R29Batch7Repositories {
  return {
    f31Deploy: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerDeploymentReleaseMetaF31,
    ),
    f32Plugins: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerInstalledExtensionsF32,
    ),
    f33I18n: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerI18nOverrideBundlesF33,
    ),
    f34Pwa: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerMobileSyncCursorsF34,
    ),
    f35Agent: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerAutonomousAgentRunsF35,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
