import { z } from "zod";
import {
  authorizeBatch3Request,
  extractBatch3TenantId,
  getR29Batch3Runtime,
  type R29Batch3Runtime,
} from "@/lib/r29/batch3/composition-root";
import type { F14SearchCheckpointRow } from "@/lib/r29/batch3/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F14_FEATURE_CODE = "R29-F14";
export const F14_ROUTE_KEY =
  "/api/v2/bitlishortener/r24-hybrid-lexical-vector-search-adapter";
export const F14_EVENT_TYPE =
  "com.meridian.r29.r24_hybrid_lexical_vector_search_adapter.v1";

export const f14DocumentSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  content: z.string().min(1),
  vector: z.array(z.number()).max(256).optional(),
});

export const f14CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  indexName: z.string().min(1).max(128),
  cursorToken: z.string().min(1).max(128).default("cursor_0"),
  queryText: z.string().max(512).optional(),
  documents: z.array(f14DocumentSchema).max(200).optional(),
  queryVector: z.array(z.number()).max(256).optional(),
  status: z.enum(["active", "paused"]).default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f14UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  cursorToken: z.string().min(1).max(128).optional(),
  status: z.enum(["active", "paused"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F14SearchDocument = z.infer<typeof f14DocumentSchema>;

export interface HybridSearchHit {
  id: string;
  title: string;
  bm25Score: number;
  vectorScore: number;
  rrfScore: number;
  bm25Rank: number | null;
  vectorRank: number | null;
}

export interface RunHybridBm25VectorRrfParams {
  documents: F14SearchDocument[];
  queryText?: string;
  queryVector?: number[];
  rrfK?: number;
}

const BM25_K1 = 1.5;
const BM25_B = 0.75;
const DEFAULT_RRF_K = 60;

function tokenize(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!normalized) {
    return [];
  }
  return normalized.split(/\s+/).filter((token) => token.length > 0);
}

function roundScore(value: number): number {
  return Number(value.toFixed(6));
}

function cosineSimilarity(a?: number[], b?: number[]): number {
  if (!a || !b || a.length === 0 || b.length === 0) {
    return 0;
  }
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function runHybridBm25VectorRrf(
  params: RunHybridBm25VectorRrfParams,
): HybridSearchHit[] {
  const docs = params.documents;
  if (!docs || docs.length === 0) {
    return [];
  }

  const rrfK =
    typeof params.rrfK === "number" &&
    Number.isFinite(params.rrfK) &&
    params.rrfK > 0
      ? params.rrfK
      : DEFAULT_RRF_K;

  const docCount = docs.length;
  const docTermFreqs: Array<Record<string, number>> = [];
  const docLengths: number[] = [];
  const docFreqs: Record<string, number> = {};
  let totalLength = 0;

  for (let i = 0; i < docCount; i += 1) {
    const doc = docs[i];
    const tokens = tokenize(`${doc.title} ${doc.content}`);
    const tf: Record<string, number> = {};
    for (let j = 0; j < tokens.length; j += 1) {
      const token = tokens[j];
      tf[token] = (tf[token] ?? 0) + 1;
    }
    const uniqueTerms = Object.keys(tf);
    for (let j = 0; j < uniqueTerms.length; j += 1) {
      const term = uniqueTerms[j];
      docFreqs[term] = (docFreqs[term] ?? 0) + 1;
    }
    docTermFreqs.push(tf);
    docLengths.push(tokens.length);
    totalLength += tokens.length;
  }

  const avgDocLength = totalLength > 0 ? totalLength / docCount : 1;

  const rawQueryTokens = params.queryText ? tokenize(params.queryText) : [];
  const uniqueQueryTerms: string[] = [];
  const seenQueryTerms: Record<string, boolean> = {};
  for (let i = 0; i < rawQueryTokens.length; i += 1) {
    const token = rawQueryTokens[i];
    if (!seenQueryTerms[token]) {
      seenQueryTerms[token] = true;
      uniqueQueryTerms.push(token);
    }
  }

  const scored: Array<{
    id: string;
    title: string;
    bm25Score: number;
    vectorScore: number;
    hasVector: boolean;
  }> = [];

  for (let i = 0; i < docCount; i += 1) {
    const doc = docs[i];
    const tf = docTermFreqs[i];
    const dl = docLengths[i];

    let bm25 = 0;
    for (let j = 0; j < uniqueQueryTerms.length; j += 1) {
      const term = uniqueQueryTerms[j];
      const freq = tf[term] ?? 0;
      if (freq <= 0) {
        continue;
      }
      const df = docFreqs[term] ?? 0;
      const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
      const numerator = freq * (BM25_K1 + 1);
      const denominator =
        freq + BM25_K1 * (1 - BM25_B + BM25_B * (dl / avgDocLength));
      bm25 += idf * (numerator / denominator);
    }

    const hasVector = Boolean(
      params.queryVector &&
        params.queryVector.length > 0 &&
        doc.vector &&
        doc.vector.length > 0,
    );
    const vectorScore = hasVector
      ? cosineSimilarity(params.queryVector, doc.vector)
      : 0;

    scored.push({
      id: doc.id,
      title: doc.title,
      bm25Score: bm25,
      vectorScore,
      hasVector,
    });
  }

  const lexicalCandidates = scored
    .filter((item) => item.bm25Score > 0)
    .sort((a, b) => {
      if (b.bm25Score !== a.bm25Score) {
        return b.bm25Score - a.bm25Score;
      }
      return a.id.localeCompare(b.id);
    });

  const bm25RankById: Record<string, number> = {};
  for (let i = 0; i < lexicalCandidates.length; i += 1) {
    bm25RankById[lexicalCandidates[i].id] = i + 1;
  }

  const vectorCandidates = scored
    .filter((item) => item.hasVector && item.vectorScore > 0)
    .sort((a, b) => {
      if (b.vectorScore !== a.vectorScore) {
        return b.vectorScore - a.vectorScore;
      }
      return a.id.localeCompare(b.id);
    });

  const vectorRankById: Record<string, number> = {};
  for (let i = 0; i < vectorCandidates.length; i += 1) {
    vectorRankById[vectorCandidates[i].id] = i + 1;
  }

  const hits: HybridSearchHit[] = [];
  for (let i = 0; i < scored.length; i += 1) {
    const item = scored[i];
    const bm25Rank =
      typeof bm25RankById[item.id] === "number" ? bm25RankById[item.id] : null;
    const vectorRank =
      typeof vectorRankById[item.id] === "number"
        ? vectorRankById[item.id]
        : null;

    const bm25Rrf = bm25Rank !== null ? 1 / (rrfK + bm25Rank) : 0;
    const vectorRrf = vectorRank !== null ? 1 / (rrfK + vectorRank) : 0;

    hits.push({
      id: item.id,
      title: item.title,
      bm25Score: roundScore(item.bm25Score),
      vectorScore: roundScore(item.vectorScore),
      rrfScore: roundScore(bm25Rrf + vectorRrf),
      bm25Rank,
      vectorRank,
    });
  }

  hits.sort((a, b) => {
    if (b.rrfScore !== a.rrfScore) {
      return b.rrfScore - a.rrfScore;
    }
    if (b.bm25Score !== a.bm25Score) {
      return b.bm25Score - a.bm25Score;
    }
    if (b.vectorScore !== a.vectorScore) {
      return b.vectorScore - a.vectorScore;
    }
    return a.id.localeCompare(b.id);
  });

  return hits;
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
      ...extraHeaders,
    },
  });
}

function serializeF14(row: F14SearchCheckpointRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    indexName: row.indexName,
    cursorToken: row.cursorToken,
    indexedDocs: row.indexedDocs,
    status: row.status,
    payloadJson: row.payloadJson,
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function extractStoredDocuments(
  rows: F14SearchCheckpointRow[],
): F14SearchDocument[] {
  const docs: F14SearchDocument[] = [];
  const seenIds: Record<string, boolean> = {};
  for (let i = 0; i < rows.length; i += 1) {
    const payload = rows[i].payloadJson;
    if (!payload || typeof payload !== "object") {
      continue;
    }
    const rawDocs = (payload as Record<string, unknown>).documents;
    if (!Array.isArray(rawDocs)) {
      continue;
    }
    for (let j = 0; j < rawDocs.length; j += 1) {
      const parsed = f14DocumentSchema.safeParse(rawDocs[j]);
      if (parsed.success && !seenIds[parsed.data.id]) {
        seenIds[parsed.data.id] = true;
        docs.push(parsed.data);
      }
    }
  }
  return docs;
}

function handleDomainError(
  err: unknown,
  runtime: R29Batch3Runtime,
  tenantId: string,
  fallbackCode: string,
  fallbackMessage: string,
): Response {
  if (err instanceof z.ZodError) {
    return jsonResponse(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid R29-F14 search payload.",
          issues: err.issues,
        },
      },
      400,
    );
  }
  if (err instanceof OptimisticLockConflictError) {
    return jsonResponse(
      { error: { code: "VERSION_CONFLICT", message: err.message } },
      409,
    );
  }
  if (err instanceof EntityNotFoundError) {
    return jsonResponse(
      { error: { code: "NOT_FOUND", message: err.message } },
      404,
    );
  }
  runtime.circuitBreaker.recordFailure(tenantId);
  return jsonResponse(
    {
      error: {
        code: fallbackCode,
        message: err instanceof Error ? err.message : fallbackMessage,
      },
    },
    500,
  );
}

export function createF14Handlers(
  getRuntime: () => R29Batch3Runtime = getR29Batch3Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = getRuntime();
      const requestedTenantId = extractBatch3TenantId(req);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      try {
        const items = await runtime.repos.f14Search.listByTenant(
          auth.principal.tenantId,
        );
        const url = new URL(req.url);
        const queryText = (
          url.searchParams.get("queryText") ||
          url.searchParams.get("q") ||
          ""
        ).trim();

        const hits = queryText
          ? runHybridBm25VectorRrf({
              documents: extractStoredDocuments(items),
              queryText,
            })
          : null;

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F14_FEATURE_CODE,
          items: items.map(serializeF14),
          ...(hits ? { hits } : {}),
          latencyMs: Math.max(0, Date.now() - startedAt),
          circuitState: runtime.circuitBreaker.getState(
            auth.principal.tenantId,
          ),
        });
      } catch (err) {
        return handleDomainError(
          err,
          runtime,
          auth.principal.tenantId,
          "INTERNAL_ERROR",
          "Unexpected error",
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const bodyTenant =
        rawBody && typeof rawBody === "object"
          ? String((rawBody as Record<string, unknown>).workspaceId || "")
          : "";
      const requestedTenantId = extractBatch3TenantId(req, bodyTenant);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f14CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F14 hybrid search payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);
      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          auth.principal.tenantId,
          F14_ROUTE_KEY,
          idempKey,
        );
        if (existing) {
          if (existing.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message: "Idempotency-Key reused with different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(existing.responseJson, existing.responseCode, {
            "X-Idempotent-Replay": "true",
          });
        }
      }

      try {
        const documents = parsed.data.documents ?? [];
        const indexedDocs = documents.length;
        const rankedHits =
          documents.length > 0
            ? runHybridBm25VectorRrf({
                documents,
                queryText: parsed.data.queryText,
                queryVector: parsed.data.queryVector,
              })
            : [];

        const auditChecksum = sha256Canonical({
          tenantId: auth.principal.tenantId,
          indexName: parsed.data.indexName,
          cursorToken: parsed.data.cursorToken,
          indexedDocs,
          status: parsed.data.status,
        });

        const created = await runtime.repos.f14Search.create({
          tenantId: auth.principal.tenantId,
          idempotencyKey: idempKey,
          indexName: parsed.data.indexName,
          cursorToken: parsed.data.cursorToken,
          indexedDocs,
          status: parsed.data.status,
          payloadJson: {
            queryText: parsed.data.queryText ?? null,
            documents,
            hits: rankedHits,
            metadata: parsed.data.metadata ?? {},
          },
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const ledger = await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F14_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "UPSERT_SEARCH_CHECKPOINT",
          payload: {
            indexName: created.indexName,
            cursorToken: created.cursorToken,
            indexedDocs: created.indexedDocs,
            status: created.status,
            hitCount: rankedHits.length,
            auditChecksum,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F14_EVENT_TYPE,
          source: F14_ROUTE_KEY,
          subject: created.id,
          tenantId: auth.principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            indexName: created.indexName,
            cursorToken: created.cursorToken,
            indexedDocs: created.indexedDocs,
            status: created.status,
            hitCount: rankedHits.length,
            ledgerHash: ledger.entryHash,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        const responseBody = {
          feature: F14_FEATURE_CODE,
          item: serializeF14(created),
          hits: rankedHits,
          event,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: auth.principal.tenantId,
            routeKey: F14_ROUTE_KEY,
            idempKey,
            requestHash,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        return jsonResponse(responseBody, 201);
      } catch (err) {
        return handleDomainError(
          err,
          runtime,
          auth.principal.tenantId,
          "PERSISTENCE_ERROR",
          "Create failed",
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const bodyTenant =
        rawBody && typeof rawBody === "object"
          ? String((rawBody as Record<string, unknown>).workspaceId || "")
          : "";
      const requestedTenantId = extractBatch3TenantId(req, bodyTenant);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f14UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F14 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      try {
        const current = await runtime.repos.f14Search.findById(
          auth.principal.tenantId,
          parsed.data.id,
        );
        if (!current) {
          throw new EntityNotFoundError();
        }

        const nextCursorToken = parsed.data.cursorToken ?? current.cursorToken;
        const nextStatus = parsed.data.status ?? current.status;
        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? current.payloadJson
            : {};
        const nextPayloadJson: Record<string, unknown> = {
          ...currentPayload,
          ...(parsed.data.metadata !== undefined
            ? { metadata: parsed.data.metadata }
            : {}),
        };

        const auditChecksum = sha256Canonical({
          tenantId: auth.principal.tenantId,
          id: current.id,
          indexName: current.indexName,
          cursorToken: nextCursorToken,
          indexedDocs: current.indexedDocs,
          status: nextStatus,
          version: current.version + 1,
        });

        const updated = await runtime.repos.f14Search.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            cursorToken: nextCursorToken,
            status: nextStatus,
            payloadJson: nextPayloadJson,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F14_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE_SEARCH_CHECKPOINT",
          payload: {
            cursorToken: updated.cursorToken,
            status: updated.status,
            version: updated.version,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F14_FEATURE_CODE,
          item: serializeF14(updated),
        });
      } catch (err) {
        return handleDomainError(
          err,
          runtime,
          auth.principal.tenantId,
          "PERSISTENCE_ERROR",
          "Update failed",
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch3TenantId(req);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const url = new URL(req.url);
      const id = (url.searchParams.get("id") || "").trim();
      if (!id) {
        return jsonResponse(
          { error: { code: "VALIDATION_ERROR", message: "Missing id param." } },
          400,
        );
      }

      try {
        const deleted = await runtime.repos.f14Search.deleteById(
          auth.principal.tenantId,
          id,
        );
        if (!deleted) {
          throw new EntityNotFoundError("Search checkpoint not found.");
        }

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F14_FEATURE_CODE,
          entityId: id,
          actorId: auth.principal.actorId,
          action: "DELETE_SEARCH_CHECKPOINT",
          payload: { deleted: true },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({ feature: F14_FEATURE_CODE, deleted: true, id });
      } catch (err) {
        return handleDomainError(
          err,
          runtime,
          auth.principal.tenantId,
          "PERSISTENCE_ERROR",
          "Delete failed",
        );
      }
    },
  };
}
