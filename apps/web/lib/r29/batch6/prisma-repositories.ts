import {
  PrismaR29AuditLedgerRepository,
  PrismaR29IdempotencyRepository,
  PrismaTenantStateRepository,
  type AuditLedgerRow,
  type IdempotencyRow,
  type PrismaDelegateLike,
} from "../shared/prisma-repositories";

export interface F26CommsDeliveryRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  messageKey: string;
  senderDomain: string;
  dkimSelector: string;
  direction: string;
  deliveryState: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F27EnterpriseScimRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  connectionKey: string;
  protocol: string;
  scimGroupId: string;
  mappedRole: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F28GraphEntityRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  entityKey: string;
  entityType: string;
  hopDepth: number;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F29AudioSessionRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  sessionKey: string;
  locale: string;
  codec: string;
  vadEnabled: boolean;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F30OcrJobRow {
  id: string;
  tenantId: string;
  idempotencyKey: string | null;
  jobKey: string;
  engineTier: string;
  pageCount: number;
  jobState: string;
  status: string;
  payloadJson: unknown;
  auditChecksum: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface R29Batch6PrismaClientLike {
  bitlishortenerCommsDeliveryLogF26: PrismaDelegateLike<F26CommsDeliveryRow>;
  bitlishortenerEnterpriseScimSyncF27: PrismaDelegateLike<F27EnterpriseScimRow>;
  bitlishortenerGraphSyncEntitiesF28: PrismaDelegateLike<F28GraphEntityRow>;
  bitlishortenerAudioMediaSessionsF29: PrismaDelegateLike<F29AudioSessionRow>;
  bitlishortenerOcrExtractionJobsF30: PrismaDelegateLike<F30OcrJobRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export interface R29Batch6Repositories {
  f26Comms: PrismaTenantStateRepository<F26CommsDeliveryRow>;
  f27Scim: PrismaTenantStateRepository<F27EnterpriseScimRow>;
  f28Graph: PrismaTenantStateRepository<F28GraphEntityRow>;
  f29Audio: PrismaTenantStateRepository<F29AudioSessionRow>;
  f30Ocr: PrismaTenantStateRepository<F30OcrJobRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch6Repositories(
  prismaClient: R29Batch6PrismaClientLike,
): R29Batch6Repositories {
  return {
    f26Comms: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCommsDeliveryLogF26,
    ),
    f27Scim: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerEnterpriseScimSyncF27,
    ),
    f28Graph: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerGraphSyncEntitiesF28,
    ),
    f29Audio: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerAudioMediaSessionsF29,
    ),
    f30Ocr: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerOcrExtractionJobsF30,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
