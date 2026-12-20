import { createHash } from "node:crypto";
import { z } from "zod";
import type { R29Batch4Runtime } from "@/lib/r29/batch4/composition-root";
import type { F16SdkContractRow } from "@/lib/r29/batch4/prisma-repositories";
import { EntityNotFoundError } from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  canonicalJson,
  sha256Canonical,
  type CloudEventEnvelope,
} from "@/lib/r29/shared/resilience";

export const F16_FEATURE_CODE = "R29-F16";
export const F16_ROUTE_KEY =
  "/api/v2/bitlishortener/frozen-v1-0-openapi-grpc-typed-client-sdks";
export const F16_EVENT_TYPE =
  "com.meridian.r29.frozen_v1_0_openapi_grpc_typed_client_sdks.v1";

export class IdempotencyConflictError extends Error {
  readonly status = 409;
  readonly code = "IDEMPOTENCY_CONFLICT";

  constructor(
    message = "Idempotency-Key already used with a different payload.",
  ) {
    super(message);
    this.name = "IdempotencyConflictError";
  }
}

export const f16FieldSpecSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_.-]+$/),
  type: z.enum([
    "string",
    "number",
    "integer",
    "boolean",
    "object",
    "array",
    "bytes",
    "timestamp",
  ]),
  required: z.boolean().default(false),
  description: z.string().max(512).optional(),
});

export const f16EndpointSpecSchema = z.object({
  path: z.string().min(1).max(256),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "RPC"]),
  operationId: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_.-]+$/),
  requestFields: z.array(f16FieldSpecSchema).max(64).default([]),
  responseFields: z.array(f16FieldSpecSchema).max(64).default([]),
});

export const f16SpecDocumentSchema = z.object({
  format: z.enum(["openapi_3_1", "grpc_proto3"]).default("openapi_3_1"),
  packageName: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._/@-]+$/)
    .default("@meridian/bitlishortener-sdk"),
  endpoints: z.array(f16EndpointSpecSchema).min(1).max(128),
});

export const f16CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  contractKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._:/-]+$/),
  specVersion: z
    .string()
    .min(2)
    .max(64)
    .regex(/^v?\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/)
    .default("1.0.0"),
  protocol: z
    .enum(["openapi_3_1", "grpc_proto3", "dual"])
    .default("openapi_3_1"),
  status: z.enum(["frozen", "draft", "deprecated"]).default("frozen"),
  spec: f16SpecDocumentSchema,
  previousSpec: f16SpecDocumentSchema.optional(),
  sdkTargets: z
    .array(z.enum(["typescript", "python"]))
    .min(1)
    .max(2)
    .default(["typescript", "python"]),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f16PatchSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  specVersion: z
    .string()
    .min(2)
    .max(64)
    .regex(/^v?\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/)
    .optional(),
  protocol: z.enum(["openapi_3_1", "grpc_proto3", "dual"]).optional(),
  status: z.enum(["frozen", "draft", "deprecated"]).optional(),
  spec: f16SpecDocumentSchema.optional(),
  sdkTargets: z
    .array(z.enum(["typescript", "python"]))
    .min(1)
    .max(2)
    .optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F16FieldSpec = z.infer<typeof f16FieldSpecSchema>;
export type F16EndpointSpec = z.infer<typeof f16EndpointSpecSchema>;
export type F16SpecDocument = z.infer<typeof f16SpecDocumentSchema>;
export type F16CreateInput = z.infer<typeof f16CreateSchema>;
export type F16PatchInput = z.infer<typeof f16PatchSchema>;
export type F16SdkTarget = "typescript" | "python";
export type F16CompatibilityStatus = "backward_compatible" | "breaking_change";

export interface F16CompatibilityViolation {
  kind:
    | "removed_endpoint"
    | "removed_request_field"
    | "removed_response_field"
    | "required_flag_changed"
    | "added_required_request_field"
    | "field_type_changed";
  path: string;
  method: string;
  fieldName?: string;
  detail: string;
}

export interface F16CompatibilityReport {
  compatibility: F16CompatibilityStatus;
  breaking: boolean;
  violations: F16CompatibilityViolation[];
}

export interface F16SdkMethodDescriptor {
  operationId: string;
  methodName: string;
  httpMethod: F16EndpointSpec["method"];
  path: string;
  requestFields: string[];
  responseFields: string[];
}

export interface F16TargetSdkManifest {
  language: F16SdkTarget;
  packageName: string;
  clientClassName: string;
  specVersion: string;
  checksumSha256: string;
  methods: F16SdkMethodDescriptor[];
  endpoints: string[];
}

export interface F16SdkManifest {
  contractKey: string;
  specVersion: string;
  protocol: string;
  contractDigestSha256: string;
  manifestChecksumSha256: string;
  endpoints: string[];
  methods: string[];
  targets: F16TargetSdkManifest[];
}

export interface F16StoredPayload {
  spec: F16SpecDocument;
  contractDigestSha256: string;
  compatibilityReport: F16CompatibilityReport;
  sdkManifest: F16SdkManifest;
  sdkTargets: F16SdkTarget[];
  metadata: Record<string, unknown>;
}

export interface F16EventData {
  id: string;
  contractKey: string;
  specVersion: string;
  protocol: string;
  compatibility: string;
  status: string;
  contractDigestSha256: string;
  action: "created" | "updated" | "deleted";
}

export interface CreateSdkContractResult {
  idempotentReplay: boolean;
  statusCode: number;
  body: Record<string, unknown>;
}

export interface UpdateSdkContractResult {
  item: F16SdkContractRow;
  contractDigestSha256: string;
  compatibilityReport: F16CompatibilityReport;
  sdkManifest: F16SdkManifest;
  event: CloudEventEnvelope<F16EventData>;
}

export interface DeleteSdkContractResult {
  deleted: true;
  id: string;
  event: CloudEventEnvelope<F16EventData>;
}

export function computeContractDigest(params: {
  contractKey: string;
  specVersion: string;
  protocol: string;
  spec: F16SpecDocument;
}): string {
  const normalizedEndpoints = [...params.spec.endpoints]
    .map((endpoint) => ({
      path: endpoint.path,
      method: endpoint.method,
      operationId: endpoint.operationId,
      requestFields: [...endpoint.requestFields].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
      responseFields: [...endpoint.responseFields].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    }))
    .sort((a, b) =>
      `${a.method}:${a.path}`.localeCompare(`${b.method}:${b.path}`),
    );

  return createHash("sha256")
    .update(
      canonicalJson({
        contractKey: params.contractKey,
        specVersion: params.specVersion,
        protocol: params.protocol,
        format: params.spec.format,
        packageName: params.spec.packageName,
        endpoints: normalizedEndpoints,
      }),
      "utf8",
    )
    .digest("hex");
}

function endpointKey(endpoint: F16EndpointSpec): string {
  return `${endpoint.method}:${endpoint.path}`;
}

export function checkSpecCompatibility(
  previousSpec: F16SpecDocument | null | undefined,
  nextSpec: F16SpecDocument,
): F16CompatibilityReport {
  if (!previousSpec) {
    return {
      compatibility: "backward_compatible",
      breaking: false,
      violations: [],
    };
  }

  const violations: F16CompatibilityViolation[] = [];
  const nextEndpointIndex: Record<string, F16EndpointSpec> = {};
  for (let i = 0; i < nextSpec.endpoints.length; i += 1) {
    const ep = nextSpec.endpoints[i];
    nextEndpointIndex[endpointKey(ep)] = ep;
  }

  for (let i = 0; i < previousSpec.endpoints.length; i += 1) {
    const prevEp = previousSpec.endpoints[i];
    const key = endpointKey(prevEp);
    const nextEp = nextEndpointIndex[key];

    if (!nextEp) {
      violations.push({
        kind: "removed_endpoint",
        path: prevEp.path,
        method: prevEp.method,
        detail: `Endpoint ${prevEp.method} ${prevEp.path} was removed.`,
      });
      continue;
    }

    const nextReqFields: Record<string, F16FieldSpec> = {};
    for (let j = 0; j < nextEp.requestFields.length; j += 1) {
      const f = nextEp.requestFields[j];
      nextReqFields[f.name] = f;
    }

    const prevReqFields: Record<string, F16FieldSpec> = {};
    for (let j = 0; j < prevEp.requestFields.length; j += 1) {
      const prevField = prevEp.requestFields[j];
      prevReqFields[prevField.name] = prevField;
      const nextField = nextReqFields[prevField.name];
      if (!nextField) {
        violations.push({
          kind: "removed_request_field",
          path: prevEp.path,
          method: prevEp.method,
          fieldName: prevField.name,
          detail: `Request field '${prevField.name}' was removed from ${prevEp.method} ${prevEp.path}.`,
        });
        continue;
      }
      if (prevField.type !== nextField.type) {
        violations.push({
          kind: "field_type_changed",
          path: prevEp.path,
          method: prevEp.method,
          fieldName: prevField.name,
          detail: `Request field '${prevField.name}' type changed from ${prevField.type} to ${nextField.type}.`,
        });
      }
      if (prevField.required !== nextField.required) {
        violations.push({
          kind: "required_flag_changed",
          path: prevEp.path,
          method: prevEp.method,
          fieldName: prevField.name,
          detail: `Request field '${prevField.name}' required flag changed from ${String(prevField.required)} to ${String(nextField.required)}.`,
        });
      }
    }

    for (let j = 0; j < nextEp.requestFields.length; j += 1) {
      const nextField = nextEp.requestFields[j];
      if (!prevReqFields[nextField.name] && nextField.required) {
        violations.push({
          kind: "added_required_request_field",
          path: prevEp.path,
          method: prevEp.method,
          fieldName: nextField.name,
          detail: `New required request field '${nextField.name}' was added to ${prevEp.method} ${prevEp.path}.`,
        });
      }
    }

    const nextResFields: Record<string, F16FieldSpec> = {};
    for (let j = 0; j < nextEp.responseFields.length; j += 1) {
      const f = nextEp.responseFields[j];
      nextResFields[f.name] = f;
    }

    for (let j = 0; j < prevEp.responseFields.length; j += 1) {
      const prevField = prevEp.responseFields[j];
      const nextField = nextResFields[prevField.name];
      if (!nextField) {
        violations.push({
          kind: "removed_response_field",
          path: prevEp.path,
          method: prevEp.method,
          fieldName: prevField.name,
          detail: `Response field '${prevField.name}' was removed from ${prevEp.method} ${prevEp.path}.`,
        });
        continue;
      }
      if (prevField.type !== nextField.type) {
        violations.push({
          kind: "field_type_changed",
          path: prevEp.path,
          method: prevEp.method,
          fieldName: prevField.name,
          detail: `Response field '${prevField.name}' type changed from ${prevField.type} to ${nextField.type}.`,
        });
      }
      if (prevField.required !== nextField.required) {
        violations.push({
          kind: "required_flag_changed",
          path: prevEp.path,
          method: prevEp.method,
          fieldName: prevField.name,
          detail: `Response field '${prevField.name}' required flag changed from ${String(prevField.required)} to ${String(nextField.required)}.`,
        });
      }
    }
  }

  const breaking = violations.length > 0;
  return {
    compatibility: breaking ? "breaking_change" : "backward_compatible",
    breaking,
    violations,
  };
}

function toCamelCase(raw: string): string {
  const parts = raw.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (parts.length === 0) return "invoke";
  return parts
    .map((part, index) => {
      const lower = part.toLowerCase();
      if (index === 0) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("");
}

function toSnakeCase(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

function toPascalCase(raw: string): string {
  const parts = raw.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (parts.length === 0) return "MeridianSdk";
  return parts
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join("");
}

export function generateSdkManifest(params: {
  contractKey: string;
  specVersion: string;
  protocol: string;
  spec: F16SpecDocument;
  contractDigestSha256: string;
  sdkTargets: F16SdkTarget[];
}): F16SdkManifest {
  const sortedEndpoints = [...params.spec.endpoints].sort((a, b) =>
    `${a.method}:${a.path}`.localeCompare(`${b.method}:${b.path}`),
  );
  const endpointLabels = sortedEndpoints.map((ep) => `${ep.method} ${ep.path}`);
  const operationIds = sortedEndpoints.map((ep) => ep.operationId);

  const uniqueTargets: F16SdkTarget[] = [];
  for (let i = 0; i < params.sdkTargets.length; i += 1) {
    const target = params.sdkTargets[i];
    if (!uniqueTargets.includes(target)) {
      uniqueTargets.push(target);
    }
  }
  uniqueTargets.sort();

  const clientBase = toPascalCase(params.contractKey);

  const targets: F16TargetSdkManifest[] = uniqueTargets.map((language) => {
    const packageName =
      language === "typescript"
        ? params.spec.packageName
        : toSnakeCase(params.spec.packageName.replace(/^@/, ""));
    const clientClassName = `${clientBase}Client`;
    const methods: F16SdkMethodDescriptor[] = sortedEndpoints.map((ep) => ({
      operationId: ep.operationId,
      methodName:
        language === "typescript"
          ? toCamelCase(ep.operationId)
          : toSnakeCase(ep.operationId),
      httpMethod: ep.method,
      path: ep.path,
      requestFields: ep.requestFields
        .map((f) => f.name)
        .sort((a, b) => a.localeCompare(b)),
      responseFields: ep.responseFields
        .map((f) => f.name)
        .sort((a, b) => a.localeCompare(b)),
    }));

    const checksumSha256 = createHash("sha256")
      .update(
        canonicalJson({
          language,
          packageName,
          clientClassName,
          specVersion: params.specVersion,
          contractDigestSha256: params.contractDigestSha256,
          methods,
          endpoints: endpointLabels,
        }),
        "utf8",
      )
      .digest("hex");

    return {
      language,
      packageName,
      clientClassName,
      specVersion: params.specVersion,
      checksumSha256,
      methods,
      endpoints: endpointLabels,
    };
  });

  const manifestChecksumSha256 = createHash("sha256")
    .update(
      canonicalJson({
        contractKey: params.contractKey,
        specVersion: params.specVersion,
        protocol: params.protocol,
        contractDigestSha256: params.contractDigestSha256,
        endpoints: endpointLabels,
        methods: operationIds,
        targets,
      }),
      "utf8",
    )
    .digest("hex");

  return {
    contractKey: params.contractKey,
    specVersion: params.specVersion,
    protocol: params.protocol,
    contractDigestSha256: params.contractDigestSha256,
    manifestChecksumSha256,
    endpoints: endpointLabels,
    methods: operationIds,
    targets,
  };
}

function extractStoredSpec(payloadJson: unknown): F16SpecDocument | null {
  if (!payloadJson || typeof payloadJson !== "object") {
    return null;
  }
  const record = payloadJson as Record<string, unknown>;
  const parsed = f16SpecDocumentSchema.safeParse(record.spec);
  return parsed.success ? parsed.data : null;
}

function extractStoredTargets(payloadJson: unknown): F16SdkTarget[] {
  if (!payloadJson || typeof payloadJson !== "object") {
    return ["typescript", "python"];
  }
  const record = payloadJson as Record<string, unknown>;
  const parsed = z
    .array(z.enum(["typescript", "python"]))
    .min(1)
    .max(2)
    .safeParse(record.sdkTargets);
  return parsed.success ? parsed.data : ["typescript", "python"];
}

function extractStoredMetadata(payloadJson: unknown): Record<string, unknown> {
  if (!payloadJson || typeof payloadJson !== "object") {
    return {};
  }
  const record = payloadJson as Record<string, unknown>;
  if (
    record.metadata &&
    typeof record.metadata === "object" &&
    !Array.isArray(record.metadata)
  ) {
    return record.metadata as Record<string, unknown>;
  }
  return {};
}

export async function listSdkContracts(
  runtime: R29Batch4Runtime,
  tenantId: string,
  limit = 50,
): Promise<F16SdkContractRow[]> {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  return runtime.repos.f16Sdk.listByTenant(tenantId, safeLimit);
}

export async function createSdkContract(
  runtime: R29Batch4Runtime,
  params: {
    tenantId: string;
    actorId: string;
    input: F16CreateInput;
    idempotencyKey: string | null;
  },
): Promise<CreateSdkContractResult> {
  const { tenantId, actorId, input, idempotencyKey } = params;
  const requestHash = sha256Canonical(input);

  if (idempotencyKey) {
    const existingIdemp = await runtime.repos.idempotency.find(
      tenantId,
      F16_ROUTE_KEY,
      idempotencyKey,
    );
    if (existingIdemp) {
      if (existingIdemp.requestHash !== requestHash) {
        throw new IdempotencyConflictError();
      }
      return {
        idempotentReplay: true,
        statusCode: existingIdemp.responseCode,
        body: {
          ...(existingIdemp.responseJson as Record<string, unknown>),
          idempotentReplay: true,
        },
      };
    }
  }

  let baselineSpec: F16SpecDocument | null = input.previousSpec ?? null;
  if (!baselineSpec) {
    const existingContracts = await runtime.repos.f16Sdk.listByTenant(
      tenantId,
      100,
    );
    const priorForKey = existingContracts.find(
      (row) => row.contractKey === input.contractKey,
    );
    if (priorForKey) {
      baselineSpec = extractStoredSpec(priorForKey.payloadJson);
    }
  }

  const compatibilityReport = checkSpecCompatibility(baselineSpec, input.spec);
  const contractDigestSha256 = computeContractDigest({
    contractKey: input.contractKey,
    specVersion: input.specVersion,
    protocol: input.protocol,
    spec: input.spec,
  });
  const sdkManifest = generateSdkManifest({
    contractKey: input.contractKey,
    specVersion: input.specVersion,
    protocol: input.protocol,
    spec: input.spec,
    contractDigestSha256,
    sdkTargets: input.sdkTargets,
  });

  const payloadJson: F16StoredPayload = {
    spec: input.spec,
    contractDigestSha256,
    compatibilityReport,
    sdkManifest,
    sdkTargets: input.sdkTargets,
    metadata: input.metadata ?? {},
  };

  const auditChecksum = sha256Canonical({
    tenantId,
    contractKey: input.contractKey,
    specVersion: input.specVersion,
    protocol: input.protocol,
    compatibility: compatibilityReport.compatibility,
    status: input.status,
    contractDigestSha256,
    manifestChecksumSha256: sdkManifest.manifestChecksumSha256,
  });

  const created = await runtime.repos.f16Sdk.create({
    tenantId,
    idempotencyKey,
    contractKey: input.contractKey,
    specVersion: input.specVersion,
    protocol: input.protocol,
    compatibility: compatibilityReport.compatibility,
    status: input.status,
    payloadJson,
    auditChecksum,
    createdBy: actorId,
    updatedBy: actorId,
  });

  const event = buildCloudEventEnvelope<F16EventData>({
    type: F16_EVENT_TYPE,
    source: F16_ROUTE_KEY,
    subject: created.id,
    tenantId,
    data: {
      id: created.id,
      contractKey: created.contractKey,
      specVersion: created.specVersion,
      protocol: created.protocol,
      compatibility: created.compatibility,
      status: created.status,
      contractDigestSha256,
      action: "created",
    },
    signingSecret: runtime.signingSecret,
  });

  await runtime.repos.auditLedger.append({
    tenantId,
    featureCode: F16_FEATURE_CODE,
    action: "CREATE_SDK_CONTRACT",
    actorId,
    entityId: created.id,
    payload: {
      contractKey: created.contractKey,
      specVersion: created.specVersion,
      protocol: created.protocol,
      compatibility: created.compatibility,
      contractDigestSha256,
      manifestChecksumSha256: sdkManifest.manifestChecksumSha256,
    },
  });

  const responsePayload: Record<string, unknown> = {
    feature: F16_FEATURE_CODE,
    item: created,
    contractDigestSha256,
    compatibilityReport,
    sdkManifest,
    event,
  };

  if (idempotencyKey) {
    await runtime.repos.idempotency.save({
      tenantId,
      routeKey: F16_ROUTE_KEY,
      idempKey: idempotencyKey,
      requestHash,
      responseCode: 201,
      responseJson: responsePayload,
    });
  }

  return {
    idempotentReplay: false,
    statusCode: 201,
    body: responsePayload,
  };
}

export async function updateSdkContract(
  runtime: R29Batch4Runtime,
  params: {
    tenantId: string;
    actorId: string;
    input: F16PatchInput;
  },
): Promise<UpdateSdkContractResult> {
  const { tenantId, actorId, input } = params;
  const existing = await runtime.repos.f16Sdk.findById(tenantId, input.id);
  if (!existing) {
    throw new EntityNotFoundError("SDK contract record not found.");
  }

  const prevSpec = extractStoredSpec(existing.payloadJson);
  const nextSpec = input.spec ?? prevSpec;
  if (!nextSpec) {
    throw new EntityNotFoundError(
      "Existing SDK contract payload is missing specification document.",
    );
  }

  const nextSpecVersion = input.specVersion ?? existing.specVersion;
  const nextProtocol = input.protocol ?? existing.protocol;
  const nextStatus = input.status ?? existing.status;
  const nextTargets =
    input.sdkTargets ?? extractStoredTargets(existing.payloadJson);
  const nextMetadata =
    input.metadata ?? extractStoredMetadata(existing.payloadJson);

  const compatibilityReport = input.spec
    ? checkSpecCompatibility(prevSpec, nextSpec)
    : {
        compatibility:
          existing.compatibility === "breaking_change"
            ? ("breaking_change" as const)
            : ("backward_compatible" as const),
        breaking: existing.compatibility === "breaking_change",
        violations: [],
      };

  const contractDigestSha256 = computeContractDigest({
    contractKey: existing.contractKey,
    specVersion: nextSpecVersion,
    protocol: nextProtocol,
    spec: nextSpec,
  });

  const sdkManifest = generateSdkManifest({
    contractKey: existing.contractKey,
    specVersion: nextSpecVersion,
    protocol: nextProtocol,
    spec: nextSpec,
    contractDigestSha256,
    sdkTargets: nextTargets,
  });

  const payloadJson: F16StoredPayload = {
    spec: nextSpec,
    contractDigestSha256,
    compatibilityReport,
    sdkManifest,
    sdkTargets: nextTargets,
    metadata: nextMetadata,
  };

  const auditChecksum = sha256Canonical({
    id: existing.id,
    contractKey: existing.contractKey,
    specVersion: nextSpecVersion,
    protocol: nextProtocol,
    compatibility: compatibilityReport.compatibility,
    status: nextStatus,
    contractDigestSha256,
    manifestChecksumSha256: sdkManifest.manifestChecksumSha256,
    version: input.expectedVersion + 1,
  });

  const updated = await runtime.repos.f16Sdk.updateOptimistic({
    tenantId,
    id: input.id,
    expectedVersion: input.expectedVersion,
    data: {
      specVersion: nextSpecVersion,
      protocol: nextProtocol,
      compatibility: compatibilityReport.compatibility,
      status: nextStatus,
      payloadJson,
      auditChecksum,
      updatedBy: actorId,
    },
  });

  const event = buildCloudEventEnvelope<F16EventData>({
    type: F16_EVENT_TYPE,
    source: F16_ROUTE_KEY,
    subject: updated.id,
    tenantId,
    data: {
      id: updated.id,
      contractKey: updated.contractKey,
      specVersion: updated.specVersion,
      protocol: updated.protocol,
      compatibility: updated.compatibility,
      status: updated.status,
      contractDigestSha256,
      action: "updated",
    },
    signingSecret: runtime.signingSecret,
  });

  await runtime.repos.auditLedger.append({
    tenantId,
    featureCode: F16_FEATURE_CODE,
    action: "UPDATE_SDK_CONTRACT",
    actorId,
    entityId: updated.id,
    payload: {
      contractKey: updated.contractKey,
      specVersion: updated.specVersion,
      protocol: updated.protocol,
      compatibility: updated.compatibility,
      status: updated.status,
      version: updated.version,
      contractDigestSha256,
    },
  });

  return {
    item: updated,
    contractDigestSha256,
    compatibilityReport,
    sdkManifest,
    event,
  };
}

export async function deleteSdkContract(
  runtime: R29Batch4Runtime,
  params: {
    tenantId: string;
    actorId: string;
    id: string;
  },
): Promise<DeleteSdkContractResult> {
  const { tenantId, actorId, id } = params;
  const existing = await runtime.repos.f16Sdk.findById(tenantId, id);
  if (!existing) {
    throw new EntityNotFoundError("SDK contract record not found.");
  }

  const deleted = await runtime.repos.f16Sdk.deleteById(tenantId, id);
  if (!deleted) {
    throw new EntityNotFoundError("SDK contract record not found.");
  }

  const existingDigest =
    existing.payloadJson &&
    typeof existing.payloadJson === "object" &&
    "contractDigestSha256" in existing.payloadJson &&
    typeof (existing.payloadJson as Record<string, unknown>)
      .contractDigestSha256 === "string"
      ? ((existing.payloadJson as Record<string, unknown>)
          .contractDigestSha256 as string)
      : existing.auditChecksum;

  const event = buildCloudEventEnvelope<F16EventData>({
    type: F16_EVENT_TYPE,
    source: F16_ROUTE_KEY,
    subject: id,
    tenantId,
    data: {
      id,
      contractKey: existing.contractKey,
      specVersion: existing.specVersion,
      protocol: existing.protocol,
      compatibility: existing.compatibility,
      status: "deleted",
      contractDigestSha256: existingDigest,
      action: "deleted",
    },
    signingSecret: runtime.signingSecret,
  });

  await runtime.repos.auditLedger.append({
    tenantId,
    featureCode: F16_FEATURE_CODE,
    action: "DELETE_SDK_CONTRACT",
    actorId,
    entityId: id,
    payload: {
      deleted: true,
      contractKey: existing.contractKey,
      specVersion: existing.specVersion,
    },
  });

  return {
    deleted: true,
    id,
    event,
  };
}
