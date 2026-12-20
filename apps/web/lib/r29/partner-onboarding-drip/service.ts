import { createHmac, timingSafeEqual } from "node:crypto";

export interface GdprOptOutTokenParams {
  tenantId: string;
  sequenceKey: string;
  signingSecret: string;
}

export interface VerifyGdprOptOutTokenParams {
  token: string;
  tenantId: string;
  sequenceKey: string;
  signingSecret: string;
}

export interface OnboardingDripStep {
  dayOffset: number;
  templateKey: string;
  channel: string;
}

export interface OnboardingDripScheduleParams {
  sequenceKey: string;
  stepCount: number;
  dkimVerified: boolean;
}

export interface OnboardingDripSchedule {
  sequenceKey: string;
  stepCount: number;
  readyToSend: boolean;
  warnings: string[];
  steps: OnboardingDripStep[];
}

const DEFAULT_DAY_OFFSETS: readonly number[] = [0, 2, 5, 9, 14];

function buildCanonicalGdprPayload(
  tenantId: string,
  sequenceKey: string,
): string {
  return `r29-f61:gdpr-opt-out:${tenantId}:${sequenceKey}`;
}

export function generateGdprOptOutToken(params: GdprOptOutTokenParams): string {
  const payload = buildCanonicalGdprPayload(
    params.tenantId,
    params.sequenceKey,
  );
  return createHmac("sha256", params.signingSecret)
    .update(payload, "utf8")
    .digest("hex");
}

export function verifyGdprOptOutToken(
  params: VerifyGdprOptOutTokenParams,
): boolean {
  if (!params.token) {
    return false;
  }
  const expected = generateGdprOptOutToken({
    tenantId: params.tenantId,
    sequenceKey: params.sequenceKey,
    signingSecret: params.signingSecret,
  });

  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(params.token, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function buildOnboardingDripSchedule(
  params: OnboardingDripScheduleParams,
): OnboardingDripSchedule {
  const normalizedCount = Math.max(0, Math.floor(params.stepCount));
  const warnings: string[] = [];
  let readyToSend = true;

  if (!params.dkimVerified) {
    readyToSend = false;
    warnings.push(
      "DKIM verification is required before activating outbound onboarding drip sends.",
    );
  }

  if (normalizedCount === 0) {
    readyToSend = false;
    warnings.push("Sequence must contain at least one onboarding drip step.");
  }

  const steps: OnboardingDripStep[] = [];
  let lastDayOffset = 0;

  for (let i = 0; i < normalizedCount; i += 1) {
    const presetOffset = DEFAULT_DAY_OFFSETS[i];
    const dayOffset =
      presetOffset !== undefined ? presetOffset : lastDayOffset + 7;
    lastDayOffset = dayOffset;

    steps.push({
      dayOffset,
      templateKey: `${params.sequenceKey}-step-${i + 1}`,
      channel: "email",
    });
  }

  return {
    sequenceKey: params.sequenceKey,
    stepCount: normalizedCount,
    readyToSend,
    warnings,
    steps,
  };
}
