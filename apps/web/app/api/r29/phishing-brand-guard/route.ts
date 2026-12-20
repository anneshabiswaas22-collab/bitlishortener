import { z } from "zod";
import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch12Request,
  extractBatch12TenantId,
  getR29Batch12Runtime,
  type R29Batch12Runtime,
} from "@/lib/r29/batch12/composition-root";
import {
  scanUrlForPhishingAndBrandAbuse,
  signTakedownAttestation,
} from "@/lib/r29/phishing-brand-guard/service";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const createScanSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  scanKey: z.string().min(2).max(120),
  targetUrl: z.string().min(4).max(1024),
  protectedBrands: z.array(z.string().min(2).max(64)).max(25).optional(),
});

const patchScanSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  allowlisted: z.boolean(),
  status: z.enum(["active", "allowlisted", "taken_down"]).optional(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF56Handlers(
  runtimeProvider: () => R29Batch12Runtime = () => getR29Batch12Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const auth = await authorizeBatch12Request({
        req,
        requestedTenantId: extractBatch12TenantId(req),
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items = await runtime.repos.f56PhishingGuard.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F56",
        tenantId: auth.principal.tenantId,
        items,
      });
    },

    async POST(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = createScanSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid phishing scan payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch12Request({
        req,
        requestedTenantId: extractBatch12TenantId(req, parsed.data.workspaceId),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F56",
          idempKey,
        );
        if (existing) {
          if (existing.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message:
                    "Idempotency-Key already used with a different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(existing.responseJson, existing.responseCode);
        }
      }

      const scan = scanUrlForPhishingAndBrandAbuse({
        targetUrl: parsed.data.targetUrl,
        protectedBrands: parsed.data.protectedBrands,
      });
      const attestationSignature = signTakedownAttestation({
        tenantId,
        scanKey: parsed.data.scanKey,
        verdict: scan.verdict,
        allowlisted: false,
        signingSecret: runtime.signingSecret,
      });

      const payloadJson = { scan, attestationSignature };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f56PhishingGuard.create({
        tenantId,
        idempotencyKey: idempKey,
        scanKey: parsed.data.scanKey,
        targetUrl: parsed.data.targetUrl,
        riskScore: scan.riskScore,
        verdict: scan.verdict,
        allowlisted: false,
        status: scan.verdict === "takedown" ? "taken_down" : "active",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F56",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: `phishing_guard.${scan.verdict}`,
        amountCents: 0,
        payload: {
          scanKey: created.scanKey,
          riskScore: scan.riskScore,
          signals: scan.signals,
        },
      });

      const responseBody = {
        feature: "R29-F56",
        item: created,
        scan,
        attestationSignature,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F56",
          idempKey,
          requestHash,
          responseCode: 201,
          responseJson: responseBody,
        });
      }

      return jsonResponse(responseBody, 201);
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = patchScanSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid phishing allowlist patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch12Request({
        req,
        requestedTenantId: extractBatch12TenantId(req, parsed.data.workspaceId),
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f56PhishingGuard.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            allowlisted: parsed.data.allowlisted,
            verdict: parsed.data.allowlisted ? "allow" : "takedown",
            status:
              parsed.data.status ??
              (parsed.data.allowlisted ? "allowlisted" : "taken_down"),
            updatedBy: auth.principal.actorId,
          },
        });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            { error: { code: "VERSION_CONFLICT", message: err.message } },
            409,
          );
        }
        throw err;
      }

      return jsonResponse({ feature: "R29-F56", item: updated }, 200);
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const id = new URL(req.url).searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          { error: { code: "MISSING_ID", message: "Missing query param id." } },
          400,
        );
      }

      const auth = await authorizeBatch12Request({
        req,
        requestedTenantId: extractBatch12TenantId(req),
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f56PhishingGuard.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "Phishing scan not found." } },
          404,
        );
      }
      return jsonResponse({ feature: "R29-F56", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF56Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
