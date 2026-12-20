import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type DealStage =
  | "registered"
  | "approved"
  | "synced_r26"
  | "conflict_locked"
  | "rejected";

const DEAL_STAGES: ReadonlySet<DealStage> = new Set<DealStage>([
  "registered",
  "approved",
  "synced_r26",
  "conflict_locked",
  "rejected",
]);

const VALID_STAGE_TRANSITIONS: Readonly<
  Record<DealStage, ReadonlySet<DealStage>>
> = {
  registered: new Set<DealStage>(["approved", "conflict_locked", "rejected"]),
  approved: new Set<DealStage>(["synced_r26", "rejected"]),
  conflict_locked: new Set<DealStage>(["approved", "rejected"]),
  synced_r26: new Set<DealStage>([]),
  rejected: new Set<DealStage>([]),
};

export function isDealStage(value: string): value is DealStage {
  return DEAL_STAGES.has(value as DealStage);
}

export function isValidDealStageTransition(
  from: DealStage,
  to: DealStage,
): boolean {
  const allowed = VALID_STAGE_TRANSITIONS[from];
  return allowed ? allowed.has(to) : false;
}

export function computeProspectDomainHash(prospectDomain: string): string {
  const normalized = prospectDomain.trim().toLowerCase();
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

export interface ChannelConflictCheckResult {
  conflict: boolean;
  lockedByPartnerId?: string;
  lockedByDealId?: string;
}

export function detectChannelConflict(params: {
  existingDeals: Array<{
    id: string;
    partnerId: string;
    prospectDomainHash: string;
    ownerLockExpiresAt: Date;
  }>;
  partnerId: string;
  prospectDomainHash: string;
  now: Date;
}): ChannelConflictCheckResult {
  const nowMs = params.now.getTime();
  for (const deal of params.existingDeals) {
    if (
      deal.prospectDomainHash === params.prospectDomainHash &&
      deal.partnerId !== params.partnerId &&
      deal.ownerLockExpiresAt.getTime() > nowMs
    ) {
      return {
        conflict: true,
        lockedByPartnerId: deal.partnerId,
        lockedByDealId: deal.id,
      };
    }
  }
  return { conflict: false };
}

export interface R26CrmSyncPayloadParams {
  tenantId: string;
  dealKey: string;
  partnerId: string;
  dealValueCents: number;
  signingSecret: string;
}

function serializeR26CrmSyncPayload(params: {
  tenantId: string;
  dealKey: string;
  partnerId: string;
  dealValueCents: number;
}): string {
  return JSON.stringify({
    dealKey: params.dealKey,
    dealValueCents: params.dealValueCents,
    partnerId: params.partnerId,
    tenantId: params.tenantId,
  });
}

export function signR26CrmSyncPayload(params: R26CrmSyncPayloadParams): string {
  const canonical = serializeR26CrmSyncPayload({
    tenantId: params.tenantId,
    dealKey: params.dealKey,
    partnerId: params.partnerId,
    dealValueCents: params.dealValueCents,
  });
  return createHmac("sha256", params.signingSecret)
    .update(canonical, "utf8")
    .digest("hex");
}

export function verifyR26CrmSyncPayload(
  params: R26CrmSyncPayloadParams & { signature: string },
): boolean {
  if (!params.signature || typeof params.signature !== "string") {
    return false;
  }
  const expected = signR26CrmSyncPayload(params);
  const sigBuf = Buffer.from(params.signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return timingSafeEqual(sigBuf, expBuf);
}
