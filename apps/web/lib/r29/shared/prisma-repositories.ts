import { computeLedgerEntryHash } from "./resilience";

export class OptimisticLockConflictError extends Error {
  readonly status = 409;
  constructor(message = "Optimistic lock conflict: expectedVersion mismatch.") {
    super(message);
    this.name = "OptimisticLockConflictError";
  }
}

export class EntityNotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Requested resource not found in tenant scope.") {
    super(message);
    this.name = "EntityNotFoundError";
  }
}

export interface F01StateRow {
  id: string;
  tenantId: string;
  name: string;
  edgeSlug: string;
  destinationUrl: string;
  dagNodesJson: unknown;
  dagEdgesJson: unknown;
  compiledAstHash: string;
  checkpointDigest: string;
  status: string;
  lastLatencyMs: number;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F02StateRow {
  id: string;
  tenantId: string;
  pipelineName: string;
  attributionModel: string;
  windowDays: number;
  maxConcurrency: number;
  backpressureThreshold: number;
  totalRevenueCents: number;
  totalConversions: number;
  checksumSha256: string;
  touchpointsJson: unknown;
  status: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F03StateRow {
  id: string;
  tenantId: string;
  hostname: string;
  certStatus: string;
  issuer: string;
  lamportClock: number;
  vectorClockJson: unknown;
  snapshotDigest: string;
  encryptedKeyCipher: string | null;
  encryptedKeyIv: string | null;
  encryptedKeyTag: string | null;
  expiresAt: Date | null;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F04StateRow {
  id: string;
  tenantId: string;
  label: string;
  shortUrl: string;
  iosUniversalLink: string | null;
  androidAppLink: string | null;
  fallbackUrl: string;
  qrConfigJson: unknown;
  confidenceScore: number;
  groundingSpansJson: unknown;
  webhookUrl: string | null;
  webhookSignature: string | null;
  status: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface F05StateRow {
  id: string;
  tenantId: string;
  programName: string;
  partnerId: string;
  commissionBps: number;
  currency: string;
  ruleDagNodesJson: unknown;
  ruleDagEdgesJson: unknown;
  ruleDigestSha256: string;
  totalAccruedCents: number;
  lastLedgerHash: string;
  status: string;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface IdempotencyRow {
  id: string;
  tenantId: string;
  routeKey: string;
  idempKey: string;
  requestHash: string;
  responseCode: number;
  responseJson: unknown;
  createdAt: Date;
}

export interface AuditLedgerRow {
  id: string;
  tenantId: string;
  featureCode: string;
  entityId: string;
  actorId: string;
  action: string;
  amountCents: number;
  payloadJson: unknown;
  prevHash: string;
  entryHash: string;
  createdAt: Date;
}

export interface PrismaDelegateLike<TRow> {
  findMany(args: Record<string, unknown>): Promise<TRow[]>;
  findFirst(args: Record<string, unknown>): Promise<TRow | null>;
  create(args: { data: Record<string, unknown> }): Promise<TRow>;
  updateMany(args: {
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }): Promise<{ count: number }>;
  deleteMany(args: {
    where: Record<string, unknown>;
  }): Promise<{ count: number }>;
}

export interface R29Batch1PrismaClientLike {
  bitlishortenerCoreF01State: PrismaDelegateLike<F01StateRow>;
  bitlishortenerCoreF02State: PrismaDelegateLike<F02StateRow>;
  bitlishortenerCoreF03State: PrismaDelegateLike<F03StateRow>;
  bitlishortenerCoreF04State: PrismaDelegateLike<F04StateRow>;
  bitlishortenerCoreF05State: PrismaDelegateLike<F05StateRow>;
  bitlishortenerR29IdempotencyKey: PrismaDelegateLike<IdempotencyRow>;
  bitlishortenerR29AuditLedger: PrismaDelegateLike<AuditLedgerRow>;
}

export class PrismaTenantStateRepository<
  TRow extends { id: string; tenantId: string; version: number },
> {
  constructor(private readonly delegate: PrismaDelegateLike<TRow>) {}

  async listByTenant(tenantId: string, limit = 50): Promise<TRow[]> {
    return this.delegate.findMany({
      where: { tenantId },
      orderBy: { updatedAt: "desc" },
      take: limit,
    });
  }

  async findById(tenantId: string, id: string): Promise<TRow | null> {
    return this.delegate.findFirst({
      where: { id, tenantId },
    });
  }

  async create(data: Record<string, unknown>): Promise<TRow> {
    return this.delegate.create({ data });
  }

  async updateOptimistic(params: {
    tenantId: string;
    id: string;
    expectedVersion: number;
    data: Record<string, unknown>;
  }): Promise<TRow> {
    const existing = await this.findById(params.tenantId, params.id);
    if (!existing) {
      throw new EntityNotFoundError();
    }
    if (existing.version !== params.expectedVersion) {
      throw new OptimisticLockConflictError(
        `Version conflict: expected ${params.expectedVersion}, actual ${existing.version}.`,
      );
    }

    const updated = await this.delegate.updateMany({
      where: {
        id: params.id,
        tenantId: params.tenantId,
        version: params.expectedVersion,
      },
      data: {
        ...params.data,
        version: params.expectedVersion + 1,
      },
    });

    if (updated.count === 0) {
      throw new OptimisticLockConflictError();
    }

    const fresh = await this.findById(params.tenantId, params.id);
    if (!fresh) {
      throw new EntityNotFoundError();
    }
    return fresh;
  }

  async deleteById(tenantId: string, id: string): Promise<boolean> {
    const res = await this.delegate.deleteMany({
      where: { id, tenantId },
    });
    return res.count > 0;
  }
}

export class PrismaR29IdempotencyRepository {
  constructor(private readonly delegate: PrismaDelegateLike<IdempotencyRow>) {}

  async find(
    tenantId: string,
    routeKey: string,
    idempKey: string,
  ): Promise<IdempotencyRow | null> {
    return this.delegate.findFirst({
      where: { tenantId, routeKey, idempKey },
    });
  }

  async save(params: {
    tenantId: string;
    routeKey: string;
    idempKey: string;
    requestHash: string;
    responseCode: number;
    responseJson: unknown;
  }): Promise<IdempotencyRow> {
    return this.delegate.create({
      data: {
        tenantId: params.tenantId,
        routeKey: params.routeKey,
        idempKey: params.idempKey,
        requestHash: params.requestHash,
        responseCode: params.responseCode,
        responseJson: params.responseJson,
      },
    });
  }
}

export class PrismaR29AuditLedgerRepository {
  constructor(private readonly delegate: PrismaDelegateLike<AuditLedgerRow>) {}

  async getLatestHash(tenantId: string, featureCode: string): Promise<string> {
    const latest = await this.delegate.findFirst({
      where: { tenantId, featureCode },
      orderBy: { createdAt: "desc" },
    });
    return latest ? latest.entryHash : "GENESIS";
  }

  async append(params: {
    tenantId: string;
    featureCode: string;
    entityId: string;
    actorId: string;
    action: string;
    amountCents?: number;
    payload: unknown;
  }): Promise<AuditLedgerRow> {
    const prevHash = await this.getLatestHash(
      params.tenantId,
      params.featureCode,
    );
    const amountCents = params.amountCents ?? 0;
    const entryHash = computeLedgerEntryHash({
      tenantId: params.tenantId,
      featureCode: params.featureCode,
      entityId: params.entityId,
      actorId: params.actorId,
      action: params.action,
      amountCents,
      payload: params.payload,
      prevHash,
    });
    return this.delegate.create({
      data: {
        tenantId: params.tenantId,
        featureCode: params.featureCode,
        entityId: params.entityId,
        actorId: params.actorId,
        action: params.action,
        amountCents,
        payloadJson: params.payload,
        prevHash,
        entryHash,
      },
    });
  }

  async listByEntity(
    tenantId: string,
    entityId: string,
  ): Promise<AuditLedgerRow[]> {
    return this.delegate.findMany({
      where: { tenantId, entityId },
      orderBy: { createdAt: "asc" },
    });
  }
}

export interface R29Batch1Repositories {
  f01: PrismaTenantStateRepository<F01StateRow>;
  f02: PrismaTenantStateRepository<F02StateRow>;
  f03: PrismaTenantStateRepository<F03StateRow>;
  f04: PrismaTenantStateRepository<F04StateRow>;
  f05: PrismaTenantStateRepository<F05StateRow>;
  idempotency: PrismaR29IdempotencyRepository;
  auditLedger: PrismaR29AuditLedgerRepository;
}

export function createR29Batch1Repositories(
  prismaClient: R29Batch1PrismaClientLike,
): R29Batch1Repositories {
  return {
    f01: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCoreF01State,
    ),
    f02: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCoreF02State,
    ),
    f03: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCoreF03State,
    ),
    f04: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCoreF04State,
    ),
    f05: new PrismaTenantStateRepository(
      prismaClient.bitlishortenerCoreF05State,
    ),
    idempotency: new PrismaR29IdempotencyRepository(
      prismaClient.bitlishortenerR29IdempotencyKey,
    ),
    auditLedger: new PrismaR29AuditLedgerRepository(
      prismaClient.bitlishortenerR29AuditLedger,
    ),
  };
}
