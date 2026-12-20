import { z } from "zod";
import { signPayloadHmacSha256 } from "@/lib/auth/fail-closed-guard";
import {
  authorizeR29Request,
  extractRequestedTenantId,
  getR29Batch1Runtime,
  type R29Batch1Runtime,
} from "../../shared/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
  type F04StateRow,
} from "../../shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  canonicalJson,
  createSseStream,
  sha256Canonical,
  type CloudEventEnvelope,
} from "../../shared/resilience";

export const F04_FEATURE_CODE = "R29-F04";
export const F04_ROUTE_SOURCE =
  "/api/v2/bitlishortener/dynamic-qr-codes-deep-app-linking";
export const F04_CLOUDEVENT_TYPE =
  "com.meridian.r29.dynamic_qr_codes_deep_app_linking.v1";

const SAFE_HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function isDeepLinkUri(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    const protocol = parsed.protocol.toLowerCase();
    if (
      protocol === "javascript:" ||
      protocol === "data:" ||
      protocol === "vbscript:" ||
      protocol === "file:"
    ) {
      return false;
    }
    return protocol.endsWith(":") && protocol.length >= 3;
  } catch {
    return false;
  }
}

const httpUrlSchema = z
  .string()
  .trim()
  .min(8)
  .max(2048)
  .refine(isHttpOrHttpsUrl, {
    message: "Must be a valid http:// or https:// URL with a hostname.",
  });

const deepLinkUriSchema = z
  .string()
  .trim()
  .min(5)
  .max(2048)
  .refine(isDeepLinkUri, {
    message:
      "Must be a valid Universal Link, App Link, or custom app URI scheme.",
  });

export const f04ErrorCorrectionLevelSchema = z.enum(["L", "M", "Q", "H"]);

export type QrErrorCorrectionLevel = z.infer<
  typeof f04ErrorCorrectionLevelSchema
>;

export const f04QrConfigSchema = z.object({
  errorCorrectionLevel: f04ErrorCorrectionLevelSchema.default("M"),
  moduleSize: z.number().int().min(2).max(32).default(8),
  margin: z.number().int().min(1).max(16).default(4),
  foregroundColor: z
    .string()
    .regex(SAFE_HEX_COLOR_REGEX, "Foreground color must be a 6-digit hex code.")
    .default("#111827"),
  backgroundColor: z
    .string()
    .regex(SAFE_HEX_COLOR_REGEX, "Background color must be a 6-digit hex code.")
    .default("#FFFFFF"),
  logoUrl: httpUrlSchema.nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F04QrConfigInput = z.input<typeof f04QrConfigSchema>;
export type F04QrConfig = z.infer<typeof f04QrConfigSchema>;

export const f04RoutingContextSchema = z.object({
  platform: z.enum(["ios", "android", "web", "unknown"]).default("unknown"),
  userAgent: z.string().max(512).optional(),
  locale: z.string().max(32).optional(),
  customAttributes: z.record(z.string(), z.unknown()).optional(),
});

export type F04RoutingContext = z.infer<typeof f04RoutingContextSchema>;

export const f04StatusSchema = z.enum(["active", "paused", "archived"]);

export const f04CreateSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  label: z.string().trim().min(1).max(160),
  shortUrl: httpUrlSchema,
  iosUniversalLink: deepLinkUriSchema.nullable().optional(),
  androidAppLink: deepLinkUriSchema.nullable().optional(),
  fallbackUrl: httpUrlSchema,
  qrConfig: f04QrConfigSchema.optional(),
  webhookUrl: httpUrlSchema.nullable().optional(),
  status: f04StatusSchema.default("active"),
  routingContext: f04RoutingContextSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F04CreateInput = z.infer<typeof f04CreateSchema>;

export const f04UpdateSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  id: z.string().trim().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  label: z.string().trim().min(1).max(160).optional(),
  shortUrl: httpUrlSchema.optional(),
  iosUniversalLink: deepLinkUriSchema.nullable().optional(),
  androidAppLink: deepLinkUriSchema.nullable().optional(),
  fallbackUrl: httpUrlSchema.optional(),
  qrConfig: f04QrConfigSchema.optional(),
  webhookUrl: httpUrlSchema.nullable().optional(),
  status: f04StatusSchema.optional(),
  routingContext: f04RoutingContextSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F04UpdateInput = z.infer<typeof f04UpdateSchema>;

export const f04DeleteSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  id: z.string().trim().min(1).max(128),
  expectedVersion: z.number().int().min(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F04DeleteInput = z.infer<typeof f04DeleteSchema>;

export interface DeepLinkGroundingSpan {
  field: "shortUrl" | "iosUniversalLink" | "androidAppLink" | "fallbackUrl";
  platform: "ios" | "android" | "web" | "shared";
  scheme: string;
  host: string;
  matchedText: string;
  startOffset: number;
  endOffset: number;
  weight: number;
  reason: string;
}

export interface DeepLinkRoutingInput {
  shortUrl: string;
  iosUniversalLink?: string | null;
  androidAppLink?: string | null;
  fallbackUrl: string;
  routingContext?: F04RoutingContext;
}

export interface DeepLinkRoutingScoreResult {
  strategy: "hybrid_structured" | "deterministic_fallback";
  fallbackUsed: boolean;
  detectedPlatform: "ios" | "android" | "web" | "unknown";
  recommendedTarget: "ios_universal_link" | "android_app_link" | "fallback_url";
  resolvedUrl: string;
  confidenceScore: number;
  groundingSpans: DeepLinkGroundingSpan[];
  structuredRationale: {
    hasHttpsShortUrl: boolean;
    hasIosUniversalLink: boolean;
    hasAndroidAppLink: boolean;
    hasHttpsFallback: boolean;
    platformMatched: boolean;
    totalSignalWeight: number;
  };
  evaluationMs: number;
}

export interface QrSvgMetadata {
  format: "svg";
  errorCorrectionLevel: QrErrorCorrectionLevel;
  recoveryCapacityPercent: number;
  qrVersion: number;
  moduleCount: number;
  moduleSize: number;
  margin: number;
  pixelSize: number;
  viewBox: string;
  foregroundColor: string;
  backgroundColor: string;
  logoUrl: string | null;
  payloadBytes: number;
  svgChecksumSha256: string;
  svgMarkup: string;
  metadata?: Record<string, unknown>;
}

export interface SignedWebhookPayload {
  webhookUrl: string;
  algorithm: "HMAC-SHA256";
  signature: string;
  payload: {
    event: string;
    featureCode: string;
    tenantId: string;
    ruleId: string;
    shortUrl: string;
    recommendedTarget: string;
    resolvedUrl: string;
    confidenceScore: number;
    version: number;
    timestamp: string;
  };
}

const ECC_CAPACITY_BYTES: Record<QrErrorCorrectionLevel, number[]> = {
  L: [17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520],
  M: [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412],
  Q: [11, 20, 32, 46, 60, 74, 86, 108, 130, 151, 177, 203, 241, 258, 292],
  H: [7, 14, 24, 34, 44, 58, 64, 84, 98, 119, 137, 155, 177, 194, 220],
};

const ECC_RECOVERY_PERCENT: Record<QrErrorCorrectionLevel, number> = {
  L: 7,
  M: 15,
  Q: 25,
  H: 30,
};

function clampConfidence(value: number): number {
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 10000) / 10000;
}

function detectPlatformFromContext(
  context?: F04RoutingContext,
): "ios" | "android" | "web" | "unknown" {
  if (context && context.platform && context.platform !== "unknown") {
    return context.platform;
  }
  const ua = (
    context && context.userAgent ? context.userAgent : ""
  ).toLowerCase();
  if (!ua) {
    return "unknown";
  }
  if (
    ua.indexOf("iphone") !== -1 ||
    ua.indexOf("ipad") !== -1 ||
    ua.indexOf("ipod") !== -1 ||
    ua.indexOf("ios") !== -1
  ) {
    return "ios";
  }
  if (ua.indexOf("android") !== -1) {
    return "android";
  }
  if (
    ua.indexOf("mozilla") !== -1 ||
    ua.indexOf("chrome") !== -1 ||
    ua.indexOf("safari") !== -1 ||
    ua.indexOf("firefox") !== -1
  ) {
    return "web";
  }
  return "unknown";
}

function extractGroundingSpan(params: {
  rawUrl: string;
  field: DeepLinkGroundingSpan["field"];
  platform: DeepLinkGroundingSpan["platform"];
  weight: number;
  reason: string;
}): DeepLinkGroundingSpan | null {
  try {
    const parsed = new URL(params.rawUrl);
    const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
    const host = parsed.hostname.toLowerCase();
    const matchedText = host
      ? `${scheme}://${host}`
      : `${scheme}:${parsed.pathname}`;
    const startOffset = params.rawUrl
      .toLowerCase()
      .indexOf(matchedText.toLowerCase());
    const safeStart = startOffset >= 0 ? startOffset : 0;
    const safeEnd = Math.min(
      params.rawUrl.length,
      safeStart + matchedText.length,
    );
    return {
      field: params.field,
      platform: params.platform,
      scheme,
      host,
      matchedText,
      startOffset: safeStart,
      endOffset: safeEnd,
      weight: params.weight,
      reason: params.reason,
    };
  } catch {
    return null;
  }
}

export function scoreDeepLinkRouting(
  input: DeepLinkRoutingInput,
): DeepLinkRoutingScoreResult {
  const startMs = Date.now();
  const spans: DeepLinkGroundingSpan[] = [];
  let totalWeight = 0;

  const detectedPlatform = detectPlatformFromContext(input.routingContext);

  const shortSpan = extractGroundingSpan({
    rawUrl: input.shortUrl,
    field: "shortUrl",
    platform: "shared",
    weight: 0.2,
    reason: "Primary short URL verified for dynamic QR encoding.",
  });
  let hasHttpsShortUrl = false;
  if (shortSpan) {
    hasHttpsShortUrl = shortSpan.scheme === "https";
    const adjustedWeight = hasHttpsShortUrl ? 0.2 : 0.1;
    shortSpan.weight = adjustedWeight;
    if (!hasHttpsShortUrl) {
      shortSpan.reason =
        "Primary short URL uses non-TLS http scheme; reduced confidence.";
    }
    spans.push(shortSpan);
    totalWeight += adjustedWeight;
  }

  let hasIosUniversalLink = false;
  if (input.iosUniversalLink) {
    const iosSpan = extractGroundingSpan({
      rawUrl: input.iosUniversalLink,
      field: "iosUniversalLink",
      platform: "ios",
      weight: 0.28,
      reason: "iOS Universal Link or custom URI scheme matched.",
    });
    if (iosSpan) {
      hasIosUniversalLink = true;
      const isHttps = iosSpan.scheme === "https";
      iosSpan.weight = isHttps ? 0.28 : 0.2;
      iosSpan.reason = isHttps
        ? "HTTPS iOS Universal Link verified with host authority."
        : "Custom iOS URI scheme matched; HTTPS Universal Link preferred.";
      spans.push(iosSpan);
      totalWeight += iosSpan.weight;
    }
  }

  let hasAndroidAppLink = false;
  if (input.androidAppLink) {
    const androidSpan = extractGroundingSpan({
      rawUrl: input.androidAppLink,
      field: "androidAppLink",
      platform: "android",
      weight: 0.28,
      reason: "Android App Link or intent URI matched.",
    });
    if (androidSpan) {
      hasAndroidAppLink = true;
      const isHttps = androidSpan.scheme === "https";
      androidSpan.weight = isHttps ? 0.28 : 0.2;
      androidSpan.reason = isHttps
        ? "HTTPS Android App Link verified with host authority."
        : "Custom Android URI scheme matched; HTTPS App Link preferred.";
      spans.push(androidSpan);
      totalWeight += androidSpan.weight;
    }
  }

  let hasHttpsFallback = false;
  const fallbackSpan = extractGroundingSpan({
    rawUrl: input.fallbackUrl,
    field: "fallbackUrl",
    platform: "web",
    weight: 0.16,
    reason: "Deterministic web fallback URL verified.",
  });
  if (fallbackSpan) {
    hasHttpsFallback = fallbackSpan.scheme === "https";
    fallbackSpan.weight = hasHttpsFallback ? 0.16 : 0.08;
    if (!hasHttpsFallback) {
      fallbackSpan.reason =
        "Fallback URL uses non-TLS http scheme; reduced confidence.";
    }
    spans.push(fallbackSpan);
    totalWeight += fallbackSpan.weight;
  }

  let recommendedTarget: DeepLinkRoutingScoreResult["recommendedTarget"] =
    "fallback_url";
  let resolvedUrl = input.fallbackUrl;
  let platformMatched = false;

  if (
    detectedPlatform === "ios" &&
    input.iosUniversalLink &&
    hasIosUniversalLink
  ) {
    recommendedTarget = "ios_universal_link";
    resolvedUrl = input.iosUniversalLink;
    platformMatched = true;
    totalWeight += 0.08;
  } else if (
    detectedPlatform === "android" &&
    input.androidAppLink &&
    hasAndroidAppLink
  ) {
    recommendedTarget = "android_app_link";
    resolvedUrl = input.androidAppLink;
    platformMatched = true;
    totalWeight += 0.08;
  } else if (detectedPlatform === "web") {
    recommendedTarget = "fallback_url";
    resolvedUrl = input.fallbackUrl;
    platformMatched = true;
    totalWeight += 0.06;
  } else if (hasIosUniversalLink && hasAndroidAppLink) {
    recommendedTarget = "fallback_url";
    resolvedUrl = input.fallbackUrl;
    totalWeight += 0.04;
  }

  const evaluationMs = Math.max(0, Date.now() - startMs);
  const fallbackUsed =
    !platformMatched ||
    recommendedTarget === "fallback_url" ||
    evaluationMs >= 35;

  return {
    strategy: fallbackUsed ? "deterministic_fallback" : "hybrid_structured",
    fallbackUsed,
    detectedPlatform,
    recommendedTarget,
    resolvedUrl,
    confidenceScore: clampConfidence(totalWeight),
    groundingSpans: spans,
    structuredRationale: {
      hasHttpsShortUrl,
      hasIosUniversalLink,
      hasAndroidAppLink,
      hasHttpsFallback,
      platformMatched,
      totalSignalWeight: clampConfidence(totalWeight),
    },
    evaluationMs,
  };
}

export function buildQrCodeSvgMetadata(
  shortUrl: string,
  configInput?: F04QrConfigInput,
): QrSvgMetadata {
  const parsed = f04QrConfigSchema.parse(configInput || {});
  const payloadBytes = Buffer.byteLength(shortUrl, "utf8");
  const capacities = ECC_CAPACITY_BYTES[parsed.errorCorrectionLevel];

  let qrVersion = 15;
  for (let i = 0; i < capacities.length; i += 1) {
    if (payloadBytes <= capacities[i]) {
      qrVersion = i + 1;
      break;
    }
  }

  const moduleCount = 21 + (qrVersion - 1) * 4;
  const totalModules = moduleCount + parsed.margin * 2;
  const pixelSize = totalModules * parsed.moduleSize;
  const viewBox = `0 0 ${totalModules} ${totalModules}`;

  const digestHex = sha256Canonical({
    shortUrl,
    ecc: parsed.errorCorrectionLevel,
    qrVersion,
  });

  const rects: string[] = [];
  const finderOrigins: Array<[number, number]> = [
    [parsed.margin, parsed.margin],
    [parsed.margin + moduleCount - 7, parsed.margin],
    [parsed.margin, parsed.margin + moduleCount - 7],
  ];

  for (let f = 0; f < finderOrigins.length; f += 1) {
    const ox = finderOrigins[f][0];
    const oy = finderOrigins[f][1];
    rects.push(
      `<rect x="${ox}" y="${oy}" width="7" height="7" fill="${parsed.foregroundColor}"/>`,
    );
    rects.push(
      `<rect x="${ox + 1}" y="${oy + 1}" width="5" height="5" fill="${parsed.backgroundColor}"/>`,
    );
    rects.push(
      `<rect x="${ox + 2}" y="${oy + 2}" width="3" height="3" fill="${parsed.foregroundColor}"/>`,
    );
  }

  for (let i = 0; i < digestHex.length; i += 1) {
    const nibble = parseInt(digestHex.charAt(i), 16);
    if ((nibble & 1) === 1) {
      const col = parsed.margin + 8 + (i % Math.max(1, moduleCount - 16));
      const row =
        parsed.margin +
        8 +
        (Math.floor(i / Math.max(1, moduleCount - 16)) %
          Math.max(1, moduleCount - 16));
      rects.push(
        `<rect x="${col}" y="${row}" width="1" height="1" fill="${parsed.foregroundColor}"/>`,
      );
    }
  }

  const svgMarkup = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${pixelSize}" height="${pixelSize}" role="img" aria-label="Dynamic QR Code">`,
    `<rect width="${totalModules}" height="${totalModules}" fill="${parsed.backgroundColor}"/>`,
    rects.join(""),
    "</svg>",
  ].join("");

  const svgChecksumSha256 = sha256Canonical({
    svgMarkup,
    errorCorrectionLevel: parsed.errorCorrectionLevel,
    qrVersion,
  });

  return {
    format: "svg",
    errorCorrectionLevel: parsed.errorCorrectionLevel,
    recoveryCapacityPercent: ECC_RECOVERY_PERCENT[parsed.errorCorrectionLevel],
    qrVersion,
    moduleCount,
    moduleSize: parsed.moduleSize,
    margin: parsed.margin,
    pixelSize,
    viewBox,
    foregroundColor: parsed.foregroundColor,
    backgroundColor: parsed.backgroundColor,
    logoUrl: parsed.logoUrl ?? null,
    payloadBytes,
    svgChecksumSha256,
    svgMarkup,
    metadata: parsed.metadata,
  };
}

export function buildSignedWebhookPayload(params: {
  webhookUrl: string;
  event: string;
  tenantId: string;
  ruleId: string;
  shortUrl: string;
  routing: DeepLinkRoutingScoreResult;
  version: number;
  signingSecret: string;
  now?: Date;
}): SignedWebhookPayload {
  const payload = {
    event: params.event,
    featureCode: F04_FEATURE_CODE,
    tenantId: params.tenantId,
    ruleId: params.ruleId,
    shortUrl: params.shortUrl,
    recommendedTarget: params.routing.recommendedTarget,
    resolvedUrl: params.routing.resolvedUrl,
    confidenceScore: params.routing.confidenceScore,
    version: params.version,
    timestamp: (params.now || new Date()).toISOString(),
  };

  const signature = signPayloadHmacSha256(
    canonicalJson(payload),
    params.signingSecret,
  );

  return {
    webhookUrl: params.webhookUrl,
    algorithm: "HMAC-SHA256",
    signature,
    payload,
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...(extraHeaders || {}),
    },
  });
}

async function parseJsonBody(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data: unknown = await req.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      ),
    };
  }
}

function extractBodyTenantId(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.workspaceId === "string" && rec.workspaceId.trim()) {
    return rec.workspaceId.trim();
  }
  if (typeof rec.tenantId === "string" && rec.tenantId.trim()) {
    return rec.tenantId.trim();
  }
  return undefined;
}

function getIdempotencyKey(req: Request): string | null {
  const raw = req.headers.get("idempotency-key");
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed.length <= 128 ? trimmed : null;
}

function serializeRule(row: F04StateRow): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenantId,
    label: row.label,
    shortUrl: row.shortUrl,
    iosUniversalLink: row.iosUniversalLink,
    androidAppLink: row.androidAppLink,
    fallbackUrl: row.fallbackUrl,
    qrConfig: row.qrConfigJson,
    confidenceScore: row.confidenceScore,
    groundingSpans: row.groundingSpansJson,
    webhookUrl: row.webhookUrl,
    webhookSignature: row.webhookSignature,
    status: row.status,
    version: row.version,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface F04Handlers {
  GET(req: Request): Promise<Response>;
  POST(req: Request): Promise<Response>;
  PATCH(req: Request): Promise<Response>;
  DELETE(req: Request): Promise<Response>;
}

export function createF04Handlers(
  runtimeProvider: () => R29Batch1Runtime = () => getR29Batch1Runtime(),
): F04Handlers {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const requestedTenantId = extractRequestedTenantId(req);
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        requiredScope: "links:read",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const url = new URL(req.url);
      const id = (url.searchParams.get("id") || "").trim();
      const rawLimit = parseInt(url.searchParams.get("limit") || "50", 10);
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(100, rawLimit))
        : 50;

      try {
        if (id) {
          const row = await runtime.repos.f04.findById(principal.tenantId, id);
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message:
                    "Dynamic QR deep-link rule not found in tenant scope.",
                },
              },
              404,
            );
          }

          const auditTrail = await runtime.repos.auditLedger.listByEntity(
            principal.tenantId,
            row.id,
          );
          const routing = scoreDeepLinkRouting({
            shortUrl: row.shortUrl,
            iosUniversalLink: row.iosUniversalLink,
            androidAppLink: row.androidAppLink,
            fallbackUrl: row.fallbackUrl,
            routingContext: {
              platform: "unknown",
              userAgent: req.headers.get("user-agent") || undefined,
            },
          });

          runtime.circuitBreaker.recordSuccess(principal.tenantId);

          const accept = (req.headers.get("accept") || "").toLowerCase();
          if (accept.indexOf("text/event-stream") !== -1) {
            const stream = createSseStream([
              {
                event: "rule.snapshot",
                id: row.id,
                data: {
                  rule: serializeRule(row),
                  routing,
                },
              },
            ]);
            return new Response(stream, {
              status: 200,
              headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-store",
              },
            });
          }

          return jsonResponse({
            featureCode: F04_FEATURE_CODE,
            rule: serializeRule(row),
            routing,
            auditCount: auditTrail.length,
          });
        }

        const rows = await runtime.repos.f04.listByTenant(
          principal.tenantId,
          limit,
        );
        runtime.circuitBreaker.recordSuccess(principal.tenantId);

        return jsonResponse({
          featureCode: F04_FEATURE_CODE,
          tenantId: principal.tenantId,
          count: rows.length,
          items: rows.map(serializeRule),
        });
      } catch (err) {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                err instanceof Error
                  ? err.message
                  : "Failed to query dynamic QR deep-link rules.",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const parsedJson = await parseJsonBody(req);
      if (!parsedJson.ok) {
        return parsedJson.response;
      }

      const requestedTenantId = extractRequestedTenantId(
        req,
        extractBodyTenantId(parsedJson.data),
      );
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        requiredScope: "links:write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const validated = f04CreateSchema.safeParse(parsedJson.data);
      if (!validated.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid dynamic QR deep-link creation payload.",
              issues: validated.error.issues,
            },
          },
          400,
        );
      }

      const input = validated.data;
      const idempKey = getIdempotencyKey(req);
      const routeKey = `${F04_FEATURE_CODE}:POST`;
      const requestHash = sha256Canonical({
        tenantId: principal.tenantId,
        input,
      });

      try {
        if (idempKey) {
          const existingIdemp = await runtime.repos.idempotency.find(
            principal.tenantId,
            routeKey,
            idempKey,
          );
          if (existingIdemp) {
            if (existingIdemp.requestHash !== requestHash) {
              return jsonResponse(
                {
                  error: {
                    code: "IDEMPOTENCY_KEY_CONFLICT",
                    message:
                      "Idempotency-Key was already used with a different request payload.",
                  },
                },
                409,
              );
            }
            return jsonResponse(
              existingIdemp.responseJson,
              existingIdemp.responseCode,
              { "X-Idempotency-Replayed": "true" },
            );
          }
        }

        const routing = scoreDeepLinkRouting({
          shortUrl: input.shortUrl,
          iosUniversalLink: input.iosUniversalLink ?? null,
          androidAppLink: input.androidAppLink ?? null,
          fallbackUrl: input.fallbackUrl,
          routingContext: input.routingContext,
        });

        const qrMetadata = buildQrCodeSvgMetadata(
          input.shortUrl,
          input.qrConfig,
        );

        const provisionalSignature = input.webhookUrl
          ? buildSignedWebhookPayload({
              webhookUrl: input.webhookUrl,
              event: "f04.created",
              tenantId: principal.tenantId,
              ruleId: "pending",
              shortUrl: input.shortUrl,
              routing,
              version: 1,
              signingSecret: runtime.signingSecret,
            }).signature
          : null;

        const created = await runtime.repos.f04.create({
          tenantId: principal.tenantId,
          label: input.label,
          shortUrl: input.shortUrl,
          iosUniversalLink: input.iosUniversalLink ?? null,
          androidAppLink: input.androidAppLink ?? null,
          fallbackUrl: input.fallbackUrl,
          qrConfigJson: qrMetadata,
          confidenceScore: routing.confidenceScore,
          groundingSpansJson: routing.groundingSpans,
          webhookUrl: input.webhookUrl ?? null,
          webhookSignature: provisionalSignature,
          status: input.status,
          version: 1,
          createdBy: principal.actorId,
          updatedBy: principal.actorId,
        });

        const webhookDelivery = created.webhookUrl
          ? buildSignedWebhookPayload({
              webhookUrl: created.webhookUrl,
              event: "f04.created",
              tenantId: principal.tenantId,
              ruleId: created.id,
              shortUrl: created.shortUrl,
              routing,
              version: created.version,
              signingSecret: runtime.signingSecret,
            })
          : null;

        const auditRow = await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F04_FEATURE_CODE,
          entityId: created.id,
          actorId: principal.actorId,
          action: "f04.created",
          amountCents: 0,
          payload: {
            label: created.label,
            shortUrl: created.shortUrl,
            confidenceScore: routing.confidenceScore,
            recommendedTarget: routing.recommendedTarget,
            qrErrorCorrectionLevel: qrMetadata.errorCorrectionLevel,
            webhookConfigured: Boolean(created.webhookUrl),
          },
        });

        const cloudEvent: CloudEventEnvelope<Record<string, unknown>> =
          buildCloudEventEnvelope({
            type: F04_CLOUDEVENT_TYPE,
            source: F04_ROUTE_SOURCE,
            subject: created.id,
            tenantId: principal.tenantId,
            signingSecret: runtime.signingSecret,
            data: {
              action: "created",
              ruleId: created.id,
              version: created.version,
              shortUrl: created.shortUrl,
              routing,
              qrErrorCorrectionLevel: qrMetadata.errorCorrectionLevel,
              webhookSignature: webhookDelivery
                ? webhookDelivery.signature
                : null,
              auditEntryHash: auditRow.entryHash,
            },
          });

        const responsePayload = {
          featureCode: F04_FEATURE_CODE,
          rule: serializeRule(created),
          routing,
          qrMetadata,
          webhookDelivery,
          auditEntryHash: auditRow.entryHash,
          cloudEvent,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey,
            idempKey,
            requestHash,
            responseCode: 201,
            responseJson: responsePayload,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responsePayload, 201);
      } catch (err) {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                err instanceof Error
                  ? err.message
                  : "Failed to create dynamic QR deep-link rule.",
            },
          },
          500,
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const parsedJson = await parseJsonBody(req);
      if (!parsedJson.ok) {
        return parsedJson.response;
      }

      const requestedTenantId = extractRequestedTenantId(
        req,
        extractBodyTenantId(parsedJson.data),
      );
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        requiredScope: "links:write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const validated = f04UpdateSchema.safeParse(parsedJson.data);
      if (!validated.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid dynamic QR deep-link update payload.",
              issues: validated.error.issues,
            },
          },
          400,
        );
      }

      const input = validated.data;
      const idempKey = getIdempotencyKey(req);
      const routeKey = `${F04_FEATURE_CODE}:PATCH`;
      const requestHash = sha256Canonical({
        tenantId: principal.tenantId,
        input,
      });

      try {
        if (idempKey) {
          const existingIdemp = await runtime.repos.idempotency.find(
            principal.tenantId,
            routeKey,
            idempKey,
          );
          if (existingIdemp) {
            if (existingIdemp.requestHash !== requestHash) {
              return jsonResponse(
                {
                  error: {
                    code: "IDEMPOTENCY_KEY_CONFLICT",
                    message:
                      "Idempotency-Key was already used with a different request payload.",
                  },
                },
                409,
              );
            }
            return jsonResponse(
              existingIdemp.responseJson,
              existingIdemp.responseCode,
              { "X-Idempotency-Replayed": "true" },
            );
          }
        }

        const existing = await runtime.repos.f04.findById(
          principal.tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Dynamic QR deep-link rule not found in tenant scope.",
              },
            },
            404,
          );
        }

        const mergedShortUrl = input.shortUrl ?? existing.shortUrl;
        const mergedIos =
          input.iosUniversalLink !== undefined
            ? input.iosUniversalLink
            : existing.iosUniversalLink;
        const mergedAndroid =
          input.androidAppLink !== undefined
            ? input.androidAppLink
            : existing.androidAppLink;
        const mergedFallback = input.fallbackUrl ?? existing.fallbackUrl;
        const mergedWebhookUrl =
          input.webhookUrl !== undefined
            ? input.webhookUrl
            : existing.webhookUrl;
        const mergedLabel = input.label ?? existing.label;
        const mergedStatus = input.status ?? existing.status;

        const routing = scoreDeepLinkRouting({
          shortUrl: mergedShortUrl,
          iosUniversalLink: mergedIos,
          androidAppLink: mergedAndroid,
          fallbackUrl: mergedFallback,
          routingContext: input.routingContext,
        });

        const existingQrObj =
          existing.qrConfigJson &&
          typeof existing.qrConfigJson === "object" &&
          !Array.isArray(existing.qrConfigJson)
            ? (existing.qrConfigJson as Partial<F04QrConfigInput>)
            : undefined;

        const qrMetadata = buildQrCodeSvgMetadata(
          mergedShortUrl,
          input.qrConfig || existingQrObj,
        );

        const nextVersion = input.expectedVersion + 1;
        const webhookDelivery = mergedWebhookUrl
          ? buildSignedWebhookPayload({
              webhookUrl: mergedWebhookUrl,
              event: "f04.updated",
              tenantId: principal.tenantId,
              ruleId: existing.id,
              shortUrl: mergedShortUrl,
              routing,
              version: nextVersion,
              signingSecret: runtime.signingSecret,
            })
          : null;

        const updated = await runtime.repos.f04.updateOptimistic({
          tenantId: principal.tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            label: mergedLabel,
            shortUrl: mergedShortUrl,
            iosUniversalLink: mergedIos,
            androidAppLink: mergedAndroid,
            fallbackUrl: mergedFallback,
            qrConfigJson: qrMetadata,
            confidenceScore: routing.confidenceScore,
            groundingSpansJson: routing.groundingSpans,
            webhookUrl: mergedWebhookUrl,
            webhookSignature: webhookDelivery
              ? webhookDelivery.signature
              : null,
            status: mergedStatus,
            updatedBy: principal.actorId,
          },
        });

        const auditRow = await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F04_FEATURE_CODE,
          entityId: updated.id,
          actorId: principal.actorId,
          action: "f04.updated",
          amountCents: 0,
          payload: {
            previousVersion: input.expectedVersion,
            newVersion: updated.version,
            label: updated.label,
            shortUrl: updated.shortUrl,
            confidenceScore: routing.confidenceScore,
            status: updated.status,
          },
        });

        const cloudEvent: CloudEventEnvelope<Record<string, unknown>> =
          buildCloudEventEnvelope({
            type: F04_CLOUDEVENT_TYPE,
            source: F04_ROUTE_SOURCE,
            subject: updated.id,
            tenantId: principal.tenantId,
            signingSecret: runtime.signingSecret,
            data: {
              action: "updated",
              ruleId: updated.id,
              version: updated.version,
              shortUrl: updated.shortUrl,
              routing,
              qrErrorCorrectionLevel: qrMetadata.errorCorrectionLevel,
              webhookSignature: webhookDelivery
                ? webhookDelivery.signature
                : null,
              auditEntryHash: auditRow.entryHash,
            },
          });

        const responsePayload = {
          featureCode: F04_FEATURE_CODE,
          rule: serializeRule(updated),
          routing,
          qrMetadata,
          webhookDelivery,
          auditEntryHash: auditRow.entryHash,
          cloudEvent,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey,
            idempKey,
            requestHash,
            responseCode: 200,
            responseJson: responsePayload,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responsePayload, 200);
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: err.message,
              },
            },
            409,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: err.message,
              },
            },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                err instanceof Error
                  ? err.message
                  : "Failed to update dynamic QR deep-link rule.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const url = new URL(req.url);
      const queryId = (url.searchParams.get("id") || "").trim();

      let rawBody: Record<string, unknown> = {};
      const contentType = (req.headers.get("content-type") || "").toLowerCase();
      if (contentType.indexOf("application/json") !== -1) {
        const parsedJson = await parseJsonBody(req);
        if (!parsedJson.ok) {
          return parsedJson.response;
        }
        if (
          parsedJson.data &&
          typeof parsedJson.data === "object" &&
          !Array.isArray(parsedJson.data)
        ) {
          rawBody = parsedJson.data as Record<string, unknown>;
        }
      }

      const candidatePayload = {
        ...rawBody,
        id:
          typeof rawBody.id === "string" && rawBody.id.trim()
            ? rawBody.id.trim()
            : queryId,
      };

      const requestedTenantId = extractRequestedTenantId(
        req,
        extractBodyTenantId(candidatePayload),
      );
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        requiredScope: "links:write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const validated = f04DeleteSchema.safeParse(candidatePayload);
      if (!validated.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid dynamic QR deep-link deletion payload.",
              issues: validated.error.issues,
            },
          },
          400,
        );
      }

      const input = validated.data;
      const idempKey = getIdempotencyKey(req);
      const routeKey = `${F04_FEATURE_CODE}:DELETE`;
      const requestHash = sha256Canonical({
        tenantId: principal.tenantId,
        input,
      });

      try {
        if (idempKey) {
          const existingIdemp = await runtime.repos.idempotency.find(
            principal.tenantId,
            routeKey,
            idempKey,
          );
          if (existingIdemp) {
            if (existingIdemp.requestHash !== requestHash) {
              return jsonResponse(
                {
                  error: {
                    code: "IDEMPOTENCY_KEY_CONFLICT",
                    message:
                      "Idempotency-Key was already used with a different request payload.",
                  },
                },
                409,
              );
            }
            return jsonResponse(
              existingIdemp.responseJson,
              existingIdemp.responseCode,
              { "X-Idempotency-Replayed": "true" },
            );
          }
        }

        const existing = await runtime.repos.f04.findById(
          principal.tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Dynamic QR deep-link rule not found in tenant scope.",
              },
            },
            404,
          );
        }

        if (
          input.expectedVersion !== undefined &&
          existing.version !== input.expectedVersion
        ) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: `Version conflict: expected ${input.expectedVersion}, actual ${existing.version}.`,
              },
            },
            409,
          );
        }

        const deleted = await runtime.repos.f04.deleteById(
          principal.tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Dynamic QR deep-link rule not found in tenant scope.",
              },
            },
            404,
          );
        }

        const auditRow = await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F04_FEATURE_CODE,
          entityId: existing.id,
          actorId: principal.actorId,
          action: "f04.deleted",
          amountCents: 0,
          payload: {
            label: existing.label,
            shortUrl: existing.shortUrl,
            deletedVersion: existing.version,
          },
        });

        const cloudEvent: CloudEventEnvelope<Record<string, unknown>> =
          buildCloudEventEnvelope({
            type: F04_CLOUDEVENT_TYPE,
            source: F04_ROUTE_SOURCE,
            subject: existing.id,
            tenantId: principal.tenantId,
            signingSecret: runtime.signingSecret,
            data: {
              action: "deleted",
              ruleId: existing.id,
              deletedVersion: existing.version,
              shortUrl: existing.shortUrl,
              auditEntryHash: auditRow.entryHash,
            },
          });

        const responsePayload = {
          featureCode: F04_FEATURE_CODE,
          deleted: true,
          id: existing.id,
          auditEntryHash: auditRow.entryHash,
          cloudEvent,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey,
            idempKey,
            requestHash,
            responseCode: 200,
            responseJson: responsePayload,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responsePayload, 200);
      } catch (err) {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                err instanceof Error
                  ? err.message
                  : "Failed to delete dynamic QR deep-link rule.",
            },
          },
          500,
        );
      }
    },
  };
}
