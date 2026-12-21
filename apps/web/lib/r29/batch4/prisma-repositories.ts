import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F16SdkContractRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  contractKey: string;
  specVersion: string;
  protocol: string;
  compatibility: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F17StoragePartitionRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  partitionKey: string;
  storageTier: string;
  backupState: string;
  checksumSha256: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F18E2eeVaultRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  secretSlug: string;
  keyVersion: number;
  cipherSuite: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F19ImporterJobRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  sourceProvider: string;
  templateSlug: string;
  importedCount: number;
  failedCount: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F20BillingUsageRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  meterName: string;
  planTier: string;
  units: number;
  unitPriceCents: number;
  totalCents: number;
  billingState: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch4PrismaClientLike {
  bitlishortenerSdkContractsF16: PrismaDelegateLike<F16SdkContractRow>;
  bitlishortenerStoragePartitionsF17: PrismaDelegateLike<F17StoragePartitionRow>;
  bitlishortenerE2eeVaultRecordsF18: PrismaDelegateLike<F18E2eeVaultRow>;
  bitlishortenerImporterJobsF19: PrismaDelegateLike<F19ImporterJobRow>;
  bitlishortenerBillingUsageLedgersF20: PrismaDelegateLike<F20BillingUsageRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch4Repositories {
  f16Sdk: PrismaTenantStateRepository<F16SdkContractRow>;
  f17Storage: PrismaTenantStateRepository<F17StoragePartitionRow>;
  f18Vault: PrismaTenantStateRepository<F18E2eeVaultRow>;
  f19Importer: PrismaTenantStateRepository<F19ImporterJobRow>;
  f20Billing: PrismaTenantStateRepository<F20BillingUsageRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch4Repositories(
  prismaClient: R29Batch4PrismaClientLike,
): R29Batch4Repositories {
  return {
    f16Sdk: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerSdkContractsF16,
    ),
    f17Storage: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerStoragePartitionsF17,
    ),
    f18Vault: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerE2eeVaultRecordsF18,
    ),
    f19Importer: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerImporterJobsF19,
    ),
    f20Billing: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerBillingUsageLedgersF20,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
