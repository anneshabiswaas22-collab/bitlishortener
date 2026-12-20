export interface TypedClientConfig {
  baseUrl: string;
  getAuthToken?: () => string | null;
  defaultTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SessionBootstrapResponse {
  ok: boolean;
  correlationId: string;
  session: {
    sessionId: string;
    tenantId: string;
    actorId: string;
    roles: string[];
    permissions: string[];
    webShellProfile: string;
    keyboardShortcutMap: Record<string, string>;
    featureFlags: Record<string, boolean>;
    expiresAt: string;
  };
}

export interface ApiClientErrorInit {
  status: number;
  code: string;
  message: string;
  retryable: boolean;
  correlationId?: string;
  correlation_id?: string;
  degradedFallbackUsed?: boolean;
  degraded_fallback_used?: boolean;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly correlationId?: string;
  readonly degradedFallbackUsed?: boolean;

  constructor(init: ApiClientErrorInit) {
    super(init.message);
    this.name = "ApiClientError";
    this.status = init.status;
    this.code = init.code;
    this.retryable = init.retryable;
    this.correlationId = init.correlationId;
    this.degradedFallbackUsed = init.degradedFallbackUsed;
  }
}

interface ErrorEnvelopeShape {
  code?: unknown;
  message?: unknown;
  correlationId?: unknown;
  correlation_id?: unknown;
  degradedFallbackUsed?: unknown;
  degraded_fallback_used?: unknown;
  error?: {
    code?: unknown;
    message?: unknown;
    correlationId?: unknown;
  };
}

const DEFAULT_TIMEOUT_MS = 15_000;

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/g, "");
}

function normalizeSlug(slug: string): string {
  return slug.replace(/^\/+|\/+$/g, "");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseErrorEnvelope(
  body: unknown,
  status: number,
  headerCorrelationId?: string,
): ApiClientError {
  if (isPlainRecord(body)) {
    const envelope = body as ErrorEnvelopeShape;
    const nested = envelope.error;
    const code =
      (typeof nested?.code === "string" && nested.code) ||
      (typeof envelope.code === "string" && envelope.code) ||
      `HTTP_${status}`;
    const message =
      (typeof nested?.message === "string" && nested.message) ||
      (typeof envelope.message === "string" && envelope.message) ||
      `Request failed with HTTP status ${status}.`;
    const correlationId =
      headerCorrelationId ||
      (typeof nested?.correlationId === "string"
        ? nested.correlationId
        : undefined) ||
      (typeof envelope.correlationId === "string"
        ? envelope.correlationId
        : typeof envelope.correlation_id === "string"
          ? envelope.correlation_id
          : undefined);
    const degradedFallbackUsed =
      typeof envelope.degradedFallbackUsed === "boolean"
        ? envelope.degradedFallbackUsed
        : typeof envelope.degraded_fallback_used === "boolean"
          ? envelope.degraded_fallback_used
          : undefined;

    return new ApiClientError({
      status,
      code,
      message,
      retryable: status === 429 || status >= 500,
      correlationId,
      degradedFallbackUsed,
    });
  }

  return new ApiClientError({
    status,
    code: `HTTP_${status}`,
    message: `Request failed with HTTP status ${status}.`,
    retryable: status === 429 || status >= 500,
    correlationId: headerCorrelationId,
  });
}

export class R29TypedApiClient {
  private readonly baseUrl: string;
  private readonly getAuthToken?: () => string | null;
  private readonly defaultTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: TypedClientConfig) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.getAuthToken = config.getAuthToken;
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async bootstrapSession(
    idempotencyKey?: string,
  ): Promise<SessionBootstrapResponse> {
    const extraHeaders: Record<string, string> = {};
    if (idempotencyKey && idempotencyKey.trim() !== "") {
      extraHeaders["Idempotency-Key"] = idempotencyKey.trim();
    }

    return this.request<SessionBootstrapResponse>("/api/v2/session/bootstrap", {
      method: "GET",
      headers: extraHeaders,
    });
  }

  async listFeatureRecords<T>(
    slug: string,
    query?: Record<string, string>,
  ): Promise<T> {
    const normalizedSlug = normalizeSlug(slug);
    const params = new URLSearchParams();
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        params.set(key, value);
      }
    }
    const qs = params.toString();
    const path = qs
      ? `/api/v2/bitlishortener/${normalizedSlug}?${qs}`
      : `/api/v2/bitlishortener/${normalizedSlug}`;

    return this.request<T>(path, { method: "GET" });
  }

  async createFeatureRecord<TReq, TRes>(
    slug: string,
    payload: TReq,
    idempotencyKey: string,
  ): Promise<TRes> {
    const normalizedSlug = normalizeSlug(slug);
    return this.request<TRes>(`/api/v2/bitlishortener/${normalizedSlug}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
    });
  }

  async updateFeatureRecord<TReq, TRes>(
    slug: string,
    payload: TReq,
    expectedVersion: number,
  ): Promise<TRes> {
    const normalizedSlug = normalizeSlug(slug);
    const bodyPayload: unknown = isPlainRecord(payload)
      ? { ...payload, expectedVersion }
      : payload;

    return this.request<TRes>(`/api/v2/bitlishortener/${normalizedSlug}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "If-Match": `"${expectedVersion}"`,
      },
      body: JSON.stringify(bodyPayload),
    });
  }

  async deleteFeatureRecord<TRes>(slug: string, id: string): Promise<TRes> {
    const normalizedSlug = normalizeSlug(slug);
    const params = new URLSearchParams({ id });
    return this.request<TRes>(
      `/api/v2/bitlishortener/${normalizedSlug}?${params.toString()}`,
      { method: "DELETE" },
    );
  }

  private async request<T>(
    path: string,
    init: {
      method: "GET" | "POST" | "PATCH" | "DELETE";
      headers?: Record<string, string>;
      body?: string;
    },
  ): Promise<T> {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(
      () => controller.abort(),
      this.defaultTimeoutMs,
    );

    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(init.headers ?? {}),
    };

    const token = this.getAuthToken?.();
    if (token && token.trim() !== "") {
      headers.Authorization = `Bearer ${token.trim()}`;
    }

    const url = `${this.baseUrl}${path}`;

    try {
      const response = await this.fetchImpl(url, {
        method: init.method,
        headers,
        body: init.body,
        credentials: "include",
        signal: controller.signal,
      });

      const correlationId =
        response.headers.get("x-correlation-id") ?? undefined;
      const rawText = await response.text();
      let parsedBody: unknown = undefined;

      if (rawText.trim() !== "") {
        try {
          parsedBody = JSON.parse(rawText);
        } catch {
          parsedBody = undefined;
        }
      }

      if (!response.ok) {
        throw parseErrorEnvelope(parsedBody, response.status, correlationId);
      }

      return parsedBody as T;
    } catch (error) {
      if (error instanceof ApiClientError) {
        throw error;
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw new ApiClientError({
          status: 408,
          code: "REQUEST_TIMEOUT",
          message: `Request to ${path} timed out after ${this.defaultTimeoutMs}ms.`,
          retryable: true,
        });
      }
      throw new ApiClientError({
        status: 503,
        code: "NETWORK_ERROR",
        message:
          error instanceof Error
            ? error.message
            : "Unexpected network error occurred.",
        retryable: true,
      });
    } finally {
      clearTimeout(timeoutHandle);
    }
  }
}

export function createR29TypedClient(
  config: TypedClientConfig,
): R29TypedApiClient {
  return new R29TypedApiClient(config);
}
