"use client";

import React, { useState, useEffect, useCallback } from "react";

export interface EdgeControlClientProps {
  workspaceId: string;
  workspaceSlug: string;
}

type FeatureKey = "r29-f01" | "r29-f02" | "r29-f03" | "r29-f04" | "r29-f05";

type ServiceHealth = "checking" | "healthy" | "degraded";

interface FeatureTabConfig {
  key: FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptyTitle: string;
  emptyDescription: string;
}

interface ControlRecord {
  id: string;
  version: number;
  status: string;
  title: string;
  subtitle: string;
  meta: string[];
  updatedAt: string | null;
  raw: Record<string, unknown>;
}

interface ErrorBannerState {
  statusCode: number | null;
  title: string;
  message: string;
}

interface FormValues {
  // R29-F01 Edge Redirects
  shortCode: string;
  destinationUrl: string;
  edgeRegion: string;
  statusCode: string;
  // R29-F02 Attribution Engine
  campaignName: string;
  attributionModel: string;
  lookbackWindowDays: string;
  currency: string;
  conversionValueCents: string;
  // R29-F03 Custom Domains & SSL
  hostname: string;
  tlsMode: string;
  autoRenewSsl: boolean;
  hstsEnabled: boolean;
  // R29-F04 Dynamic QR & Deep Links
  qrLabel: string;
  fallbackUrl: string;
  iosDeepLink: string;
  androidDeepLink: string;
  errorCorrectionLevel: string;
  // R29-F05 Affiliate Commissions
  partnerName: string;
  partnerCode: string;
  commissionRateBps: string;
  payoutCurrency: string;
  holdPeriodDays: string;
}

const FEATURE_TABS: FeatureTabConfig[] = [
  {
    key: "r29-f01",
    code: "R29-F01",
    label: "Edge Redirects",
    shortLabel: "Edge Redirects",
    endpoint: "/api/v2/bitlishortener/sub-10ms-global-edge-link-redirects",
    description:
      "Manage sub-10ms global edge link redirect rules, regional routing, and HTTP status codes.",
    emptyTitle: "No edge redirect rules yet",
    emptyDescription:
      "Create your first edge redirect rule above to distribute low-latency redirects across global PoPs.",
  },
  {
    key: "r29-f02",
    code: "R29-F02",
    label: "Attribution Engine",
    shortLabel: "Attribution",
    endpoint: "/api/v2/bitlishortener/conversion-revenue-attribution-engine",
    description:
      "Configure conversion and revenue attribution models, lookback windows, and campaign tracking.",
    emptyTitle: "No attribution rules configured",
    emptyDescription:
      "Create a conversion attribution configuration above to track multi-touch revenue across campaigns.",
  },
  {
    key: "r29-f03",
    code: "R29-F03",
    label: "Custom Domains & SSL",
    shortLabel: "Domains & SSL",
    endpoint: "/api/v2/bitlishortener/custom-branded-domains-ssl-auto-cert",
    description:
      "Provision branded custom domains with automated SSL/TLS certificate issuance and HSTS policies.",
    emptyTitle: "No custom domains provisioned",
    emptyDescription:
      "Add a branded domain above to trigger automated SSL certificate provisioning and edge verification.",
  },
  {
    key: "r29-f04",
    code: "R29-F04",
    label: "Dynamic QR & Deep Links",
    shortLabel: "QR & Deep Links",
    endpoint: "/api/v2/bitlishortener/dynamic-qr-codes-deep-app-linking",
    description:
      "Generate dynamic QR codes paired with iOS/Android deep app links and fallback web destinations.",
    emptyTitle: "No dynamic QR & deep link profiles",
    emptyDescription:
      "Create a dynamic QR configuration above to route mobile scans directly into native apps.",
  },
  {
    key: "r29-f05",
    code: "R29-F05",
    label: "Affiliate Commissions",
    shortLabel: "Affiliates",
    endpoint: "/api/v2/bitlishortener/affiliate-partner-commission-tracking",
    description:
      "Track affiliate partner commission schedules, basis-point rates, payout currencies, and hold periods.",
    emptyTitle: "No affiliate commission schedules",
    emptyDescription:
      "Create an affiliate partner rule above to track partner referrals and commission payouts.",
  },
];

const INITIAL_FORM_VALUES: FormValues = {
  shortCode: "",
  destinationUrl: "https://",
  edgeRegion: "global",
  statusCode: "302",
  campaignName: "",
  attributionModel: "last_touch",
  lookbackWindowDays: "30",
  currency: "USD",
  conversionValueCents: "4900",
  hostname: "",
  tlsMode: "strict_tls_1_3",
  autoRenewSsl: true,
  hstsEnabled: true,
  qrLabel: "",
  fallbackUrl: "https://",
  iosDeepLink: "",
  androidDeepLink: "",
  errorCorrectionLevel: "M",
  partnerName: "",
  partnerCode: "",
  commissionRateBps: "2000",
  payoutCurrency: "USD",
  holdPeriodDays: "30",
};

function generateIdempotencyKey(prefix: string): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return prefix + "-" + crypto.randomUUID();
  }
  var randA = Math.random().toString(36).slice(2, 10);
  var randB = Math.random().toString(36).slice(2, 10);
  return prefix + "-" + String(Date.now()) + "-" + randA + randB;
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(
  obj: Record<string, unknown>,
  keys: string[],
  fallback: string,
): string {
  for (var i = 0; i < keys.length; i += 1) {
    var v = obj[keys[i]];
    if (typeof v === "string" && v.trim().length > 0) {
      return v.trim();
    }
  }
  return fallback;
}

function readNumber(
  obj: Record<string, unknown>,
  keys: string[],
  fallback: number,
): number {
  for (var i = 0; i < keys.length; i += 1) {
    var v = obj[keys[i]];
    if (typeof v === "number" && !isNaN(v)) {
      return v;
    }
    if (typeof v === "string" && v.trim().length > 0) {
      var parsed = Number(v);
      if (!isNaN(parsed)) {
        return parsed;
      }
    }
  }
  return fallback;
}

function normalizeRecord(
  raw: Record<string, unknown>,
  feature: FeatureKey,
): ControlRecord {
  var id = readString(raw, ["id", "recordId", "uuid"], "unknown-id");
  var version = readNumber(raw, ["version", "rowVersion", "revision"], 1);
  var status = readString(raw, ["status", "state"], "active").toLowerCase();
  var updatedAtVal =
    raw.updatedAt || raw.updated_at || raw.createdAt || raw.created_at;
  var updatedAt = typeof updatedAtVal === "string" ? updatedAtVal : null;
  var meta: string[] = [];
  var title = id;
  var subtitle = "";

  if (feature === "r29-f01") {
    var shortCode = readString(raw, ["shortCode", "slug", "key", "name"], id);
    var destination = readString(
      raw,
      ["destinationUrl", "targetUrl", "url"],
      "No destination URL",
    );
    var region = readString(raw, ["edgeRegion", "region"], "global");
    var code = readNumber(raw, ["statusCode", "httpStatus"], 302);
    title = "/" + shortCode.replace(/^\/+/, "");
    subtitle = destination;
    meta.push("Region: " + region);
    meta.push("HTTP " + String(code));
  } else if (feature === "r29-f02") {
    var campaign = readString(raw, ["campaignName", "name", "title"], id);
    var model = readString(raw, ["attributionModel", "model"], "last_touch");
    var windowDays = readNumber(raw, ["lookbackWindowDays", "windowDays"], 30);
    var currency = readString(raw, ["currency"], "USD");
    var cents = readNumber(raw, ["conversionValueCents", "valueCents"], 0);
    title = campaign;
    subtitle = "Model: " + model;
    meta.push("Window: " + String(windowDays) + "d");
    meta.push(currency + " " + (cents / 100).toFixed(2));
  } else if (feature === "r29-f03") {
    var hostname = readString(raw, ["hostname", "domain", "name"], id);
    var tlsMode = readString(raw, ["tlsMode", "sslMode"], "strict_tls_1_3");
    var autoRenew = raw.autoRenewSsl === false ? "Manual SSL" : "Auto-Cert SSL";
    var hsts = raw.hstsEnabled === false ? "HSTS Off" : "HSTS On";
    title = hostname;
    subtitle = "TLS: " + tlsMode;
    meta.push(autoRenew);
    meta.push(hsts);
  } else if (feature === "r29-f04") {
    var qrLabel = readString(raw, ["label", "name", "title"], id);
    var fallbackUrl = readString(
      raw,
      ["fallbackUrl", "destinationUrl", "url"],
      "",
    );
    var iosLink = readString(raw, ["iosDeepLink", "iosUrl"], "");
    var androidLink = readString(raw, ["androidDeepLink", "androidUrl"], "");
    var ecc = readString(raw, ["errorCorrectionLevel", "ecc"], "M");
    title = qrLabel;
    subtitle = fallbackUrl || iosLink || androidLink || "Dynamic QR Route";
    meta.push("ECC: " + ecc);
    if (iosLink) {
      meta.push("iOS Deep Link");
    }
    if (androidLink) {
      meta.push("Android Deep Link");
    }
  } else {
    var partnerName = readString(raw, ["partnerName", "name", "title"], id);
    var partnerCode = readString(
      raw,
      ["partnerCode", "code", "referralCode"],
      "",
    );
    var bps = readNumber(raw, ["commissionRateBps", "rateBps"], 0);
    var payoutCurr = readString(raw, ["payoutCurrency", "currency"], "USD");
    var holdDays = readNumber(raw, ["holdPeriodDays", "holdDays"], 30);
    title = partnerName;
    subtitle = partnerCode ? "Code: " + partnerCode : "Affiliate Partner";
    meta.push((bps / 100).toFixed(2) + "% (" + String(bps) + " bps)");
    meta.push(payoutCurr + " / " + String(holdDays) + "d hold");
  }

  return {
    id: id,
    version: version,
    status: status,
    title: title,
    subtitle: subtitle,
    meta: meta,
    updatedAt: updatedAt,
    raw: raw,
  };
}

function extractRecordsFromResponse(
  payload: unknown,
  feature: FeatureKey,
): ControlRecord[] {
  var list: unknown[] = [];
  if (Array.isArray(payload)) {
    list = payload;
  } else if (isRecordObject(payload)) {
    if (Array.isArray(payload.items)) {
      list = payload.items;
    } else if (Array.isArray(payload.records)) {
      list = payload.records;
    } else if (Array.isArray(payload.data)) {
      list = payload.data;
    } else if (
      isRecordObject(payload.data) &&
      Array.isArray(payload.data.items)
    ) {
      list = payload.data.items;
    }
  }

  var normalized: ControlRecord[] = [];
  for (var i = 0; i < list.length; i += 1) {
    var item = list[i];
    if (isRecordObject(item)) {
      normalized.push(normalizeRecord(item, feature));
    }
  }
  return normalized;
}

function detectHealthFromPayload(payload: unknown): ServiceHealth {
  if (!isRecordObject(payload)) {
    return "healthy";
  }
  if (payload.degraded === true) {
    return "degraded";
  }
  var healthVal =
    payload.health || payload.serviceStatus || payload.systemStatus;
  if (typeof healthVal === "string") {
    var lower = healthVal.toLowerCase();
    if (lower === "degraded" || lower === "unhealthy" || lower === "down") {
      return "degraded";
    }
  }
  return "healthy";
}

function buildHttpErrorState(
  status: number,
  body: unknown,
  retryAfterHeader: string | null,
): ErrorBannerState {
  var serverMessage = "";
  if (isRecordObject(body)) {
    if (typeof body.error === "string") {
      serverMessage = body.error;
    } else if (
      isRecordObject(body.error) &&
      typeof body.error.message === "string"
    ) {
      serverMessage = body.error.message;
    } else if (typeof body.message === "string") {
      serverMessage = body.message;
    }
  }

  if (status === 401) {
    return {
      statusCode: 401,
      title: "Authentication required (401)",
      message:
        serverMessage ||
        "Your session is missing or expired. Please sign in again to manage edge control resources.",
    };
  }
  if (status === 403) {
    return {
      statusCode: 403,
      title: "Permission denied (403)",
      message:
        serverMessage ||
        "Your account does not have permission to access or modify this workspace resource.",
    };
  }
  if (status === 409) {
    return {
      statusCode: 409,
      title: "Optimistic lock conflict (409)",
      message:
        serverMessage ||
        "This record was updated by another request (version mismatch). Refresh records and try again.",
    };
  }
  if (status === 429) {
    var retrySuffix = retryAfterHeader
      ? " Retry after " + retryAfterHeader + "s."
      : " Please wait a moment before retrying.";
    return {
      statusCode: 429,
      title: "Rate limit exceeded (429)",
      message:
        (serverMessage || "Too many requests were sent to this endpoint.") +
        retrySuffix,
    };
  }
  if (status === 503) {
    return {
      statusCode: 503,
      title: "Service temporarily degraded (503)",
      message:
        serverMessage ||
        "The backing edge control store is temporarily unavailable or degraded. Retry shortly.",
    };
  }
  return {
    statusCode: status,
    title: "Request failed (" + String(status) + ")",
    message:
      serverMessage ||
      "An unexpected error occurred while communicating with the API.",
  };
}

function getTabConfig(key: FeatureKey): FeatureTabConfig {
  for (var i = 0; i < FEATURE_TABS.length; i += 1) {
    if (FEATURE_TABS[i].key === key) {
      return FEATURE_TABS[i];
    }
  }
  return FEATURE_TABS[0];
}

function formatTimestamp(iso: string | null): string {
  if (!iso) {
    return "Just now";
  }
  var parsed = new Date(iso);
  if (isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleString();
}

export function EdgeControlClient({
  workspaceId,
  workspaceSlug,
}: EdgeControlClientProps) {
  var activeTabState = useState<FeatureKey>("r29-f01");
  var activeTab = activeTabState[0];
  var setActiveTab = activeTabState[1];

  var recordsState = useState<ControlRecord[]>([]);
  var records = recordsState[0];
  var setRecords = recordsState[1];

  var loadingState = useState<boolean>(true);
  var isLoading = loadingState[0];
  var setIsLoading = loadingState[1];

  var submittingState = useState<boolean>(false);
  var isSubmitting = submittingState[0];
  var setIsSubmitting = submittingState[1];

  var busyRecordIdState = useState<string | null>(null);
  var busyRecordId = busyRecordIdState[0];
  var setBusyRecordId = busyRecordIdState[1];

  var healthState = useState<ServiceHealth>("checking");
  var serviceHealth = healthState[0];
  var setServiceHealth = healthState[1];

  var errorState = useState<ErrorBannerState | null>(null);
  var errorBanner = errorState[0];
  var setErrorBanner = errorState[1];

  var successState = useState<string | null>(null);
  var successMessage = successState[0];
  var setSuccessMessage = successState[1];

  var formState = useState<FormValues>(INITIAL_FORM_VALUES);
  var formValues = formState[0];
  var setFormValues = formState[1];

  var currentTab = getTabConfig(activeTab);

  var fetchRecords = useCallback(
    async function loadTabRecords(tabKey: FeatureKey) {
      var tab = getTabConfig(tabKey);
      setIsLoading(true);
      setErrorBanner(null);

      try {
        var url =
          tab.endpoint + "?workspaceId=" + encodeURIComponent(workspaceId);
        var response = await fetch(url, {
          method: "GET",
          credentials: "include",
          headers: {
            Accept: "application/json",
          },
        });

        var body: unknown = null;
        try {
          body = await response.json();
        } catch (_parseError) {
          body = null;
        }

        if (!response.ok) {
          var retryAfter = response.headers.get("Retry-After");
          setErrorBanner(
            buildHttpErrorState(response.status, body, retryAfter),
          );
          if (response.status === 503 || response.status >= 500) {
            setServiceHealth("degraded");
          } else {
            setServiceHealth("healthy");
          }
          setRecords([]);
          return;
        }

        var normalized = extractRecordsFromResponse(body, tabKey);
        setRecords(normalized);
        setServiceHealth(detectHealthFromPayload(body));
      } catch (err) {
        var msg =
          err instanceof Error
            ? err.message
            : "Network error while contacting edge control endpoint.";
        setErrorBanner({
          statusCode: null,
          title: "Network error",
          message: msg,
        });
        setServiceHealth("degraded");
        setRecords([]);
      } finally {
        setIsLoading(false);
      }
    },
    [workspaceId],
  );

  useEffect(
    function syncTabRecords() {
      setSuccessMessage(null);
      setServiceHealth("checking");
      void fetchRecords(activeTab);
    },
    [activeTab, fetchRecords],
  );

  function updateField<K extends keyof FormValues>(
    field: K,
    value: FormValues[K],
  ) {
    setFormValues(function (prev) {
      var next = Object.assign({}, prev);
      next[field] = value;
      return next;
    });
  }

  function buildCreatePayload(tabKey: FeatureKey): Record<string, unknown> {
    if (tabKey === "r29-f01") {
      return {
        workspaceId: workspaceId,
        shortCode: formValues.shortCode.trim(),
        destinationUrl: formValues.destinationUrl.trim(),
        edgeRegion: formValues.edgeRegion,
        statusCode: Number(formValues.statusCode) || 302,
        status: "active",
      };
    }
    if (tabKey === "r29-f02") {
      return {
        workspaceId: workspaceId,
        campaignName: formValues.campaignName.trim(),
        attributionModel: formValues.attributionModel,
        lookbackWindowDays: Number(formValues.lookbackWindowDays) || 30,
        currency: formValues.currency,
        conversionValueCents: Number(formValues.conversionValueCents) || 0,
        status: "active",
      };
    }
    if (tabKey === "r29-f03") {
      return {
        workspaceId: workspaceId,
        hostname: formValues.hostname.trim().toLowerCase(),
        tlsMode: formValues.tlsMode,
        autoRenewSsl: formValues.autoRenewSsl,
        hstsEnabled: formValues.hstsEnabled,
        status: "active",
      };
    }
    if (tabKey === "r29-f04") {
      return {
        workspaceId: workspaceId,
        label: formValues.qrLabel.trim(),
        fallbackUrl: formValues.fallbackUrl.trim(),
        iosDeepLink: formValues.iosDeepLink.trim() || undefined,
        androidDeepLink: formValues.androidDeepLink.trim() || undefined,
        errorCorrectionLevel: formValues.errorCorrectionLevel,
        status: "active",
      };
    }
    return {
      workspaceId: workspaceId,
      partnerName: formValues.partnerName.trim(),
      partnerCode: formValues.partnerCode.trim(),
      commissionRateBps: Number(formValues.commissionRateBps) || 1000,
      payoutCurrency: formValues.payoutCurrency,
      holdPeriodDays: Number(formValues.holdPeriodDays) || 30,
      status: "active",
    };
  }

  function resetCurrentTabFields(tabKey: FeatureKey) {
    setFormValues(function (prev) {
      var next = Object.assign({}, prev);
      if (tabKey === "r29-f01") {
        next.shortCode = "";
        next.destinationUrl = "https://";
      } else if (tabKey === "r29-f02") {
        next.campaignName = "";
      } else if (tabKey === "r29-f03") {
        next.hostname = "";
      } else if (tabKey === "r29-f04") {
        next.qrLabel = "";
        next.fallbackUrl = "https://";
        next.iosDeepLink = "";
        next.androidDeepLink = "";
      } else {
        next.partnerName = "";
        next.partnerCode = "";
      }
      return next;
    });
  }

  async function handleCreateSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorBanner(null);
    setSuccessMessage(null);
    setIsSubmitting(true);

    try {
      var payload = buildCreatePayload(activeTab);
      var idempotencyKey = generateIdempotencyKey(activeTab);

      var response = await fetch(currentTab.endpoint, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(payload),
      });

      var body: unknown = null;
      try {
        body = await response.json();
      } catch (_parseError) {
        body = null;
      }

      if (!response.ok) {
        var retryAfter = response.headers.get("Retry-After");
        setErrorBanner(buildHttpErrorState(response.status, body, retryAfter));
        if (response.status === 503 || response.status >= 500) {
          setServiceHealth("degraded");
        }
        return;
      }

      setServiceHealth(detectHealthFromPayload(body));
      resetCurrentTabFields(activeTab);
      setSuccessMessage(currentTab.code + " record created successfully.");
      await fetchRecords(activeTab);
    } catch (err) {
      var msg =
        err instanceof Error
          ? err.message
          : "Network error while creating record.";
      setErrorBanner({
        statusCode: null,
        title: "Create failed",
        message: msg,
      });
      setServiceHealth("degraded");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleToggleStatus(record: ControlRecord) {
    setErrorBanner(null);
    setSuccessMessage(null);
    setBusyRecordId(record.id);

    var nextStatus = record.status === "active" ? "paused" : "active";

    try {
      var response = await fetch(currentTab.endpoint, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "Idempotency-Key": generateIdempotencyKey(activeTab + "-patch"),
        },
        body: JSON.stringify({
          workspaceId: workspaceId,
          id: record.id,
          expectedVersion: record.version,
          status: nextStatus,
        }),
      });

      var body: unknown = null;
      try {
        body = await response.json();
      } catch (_parseError) {
        body = null;
      }

      if (!response.ok) {
        var retryAfter = response.headers.get("Retry-After");
        setErrorBanner(buildHttpErrorState(response.status, body, retryAfter));
        if (response.status === 503 || response.status >= 500) {
          setServiceHealth("degraded");
        }
        return;
      }

      setServiceHealth(detectHealthFromPayload(body));
      setSuccessMessage(
        "Updated " +
          record.title +
          " to " +
          nextStatus +
          " (expectedVersion " +
          String(record.version) +
          ").",
      );
      await fetchRecords(activeTab);
    } catch (err) {
      var msg =
        err instanceof Error
          ? err.message
          : "Network error while updating record.";
      setErrorBanner({
        statusCode: null,
        title: "Update failed",
        message: msg,
      });
      setServiceHealth("degraded");
    } finally {
      setBusyRecordId(null);
    }
  }

  async function handleDeleteRecord(record: ControlRecord) {
    setErrorBanner(null);
    setSuccessMessage(null);
    setBusyRecordId(record.id);

    try {
      var url =
        currentTab.endpoint +
        "?workspaceId=" +
        encodeURIComponent(workspaceId) +
        "&id=" +
        encodeURIComponent(record.id);

      var response = await fetch(url, {
        method: "DELETE",
        credentials: "include",
        headers: {
          Accept: "application/json",
        },
      });

      var body: unknown = null;
      try {
        body = await response.json();
      } catch (_parseError) {
        body = null;
      }

      if (!response.ok) {
        var retryAfter = response.headers.get("Retry-After");
        setErrorBanner(buildHttpErrorState(response.status, body, retryAfter));
        if (response.status === 503 || response.status >= 500) {
          setServiceHealth("degraded");
        }
        return;
      }

      setServiceHealth(detectHealthFromPayload(body));
      setSuccessMessage("Deleted " + record.title + " (" + record.id + ").");
      await fetchRecords(activeTab);
    } catch (err) {
      var msg =
        err instanceof Error
          ? err.message
          : "Network error while deleting record.";
      setErrorBanner({
        statusCode: null,
        title: "Delete failed",
        message: msg,
      });
      setServiceHealth("degraded");
    } finally {
      setBusyRecordId(null);
    }
  }

  function renderHealthBadge() {
    if (serviceHealth === "healthy") {
      return (
        <span
          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700"
          data-testid="edge-control-health-badge"
        >
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          Healthy
        </span>
      );
    }
    if (serviceHealth === "degraded") {
      return (
        <span
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800"
          data-testid="edge-control-health-badge"
        >
          <span className="h-2 w-2 rounded-full bg-amber-500" />
          Degraded
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-600"
        data-testid="edge-control-health-badge"
      >
        <span className="h-2 w-2 animate-pulse rounded-full bg-neutral-400" />
        Checking
      </span>
    );
  }

  function renderCreateFields() {
    if (activeTab === "r29-f01") {
      return (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Short Code
            </label>
            <input
              type="text"
              required
              value={formValues.shortCode}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("shortCode", e.target.value);
              }}
              placeholder="launch-2026"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-1">
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Destination URL
            </label>
            <input
              type="url"
              required
              value={formValues.destinationUrl}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("destinationUrl", e.target.value);
              }}
              placeholder="https://example.com/landing"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Edge Region
            </label>
            <select
              value={formValues.edgeRegion}
              onChange={function (e: React.ChangeEvent<HTMLSelectElement>) {
                updateField("edgeRegion", e.target.value);
              }}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            >
              <option value="global">Global Anycast</option>
              <option value="us-east">US East</option>
              <option value="eu-west">EU West</option>
              <option value="ap-south">AP South</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              HTTP Status
            </label>
            <select
              value={formValues.statusCode}
              onChange={function (e: React.ChangeEvent<HTMLSelectElement>) {
                updateField("statusCode", e.target.value);
              }}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            >
              <option value="301">301 Permanent</option>
              <option value="302">302 Temporary</option>
              <option value="307">307 Preserve Method</option>
            </select>
          </div>
        </div>
      );
    }

    if (activeTab === "r29-f02") {
      return (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Campaign Name
            </label>
            <input
              type="text"
              required
              value={formValues.campaignName}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("campaignName", e.target.value);
              }}
              placeholder="Q4 Product Launch"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Attribution Model
            </label>
            <select
              value={formValues.attributionModel}
              onChange={function (e: React.ChangeEvent<HTMLSelectElement>) {
                updateField("attributionModel", e.target.value);
              }}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            >
              <option value="last_touch">Last Touch</option>
              <option value="first_touch">First Touch</option>
              <option value="linear">Linear</option>
              <option value="time_decay">Time Decay</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Lookback (Days)
            </label>
            <input
              type="number"
              min={1}
              max={365}
              required
              value={formValues.lookbackWindowDays}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("lookbackWindowDays", e.target.value);
              }}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Value (Cents, {formValues.currency})
            </label>
            <input
              type="number"
              min={0}
              required
              value={formValues.conversionValueCents}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("conversionValueCents", e.target.value);
              }}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
        </div>
      );
    }

    if (activeTab === "r29-f03") {
      return (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Custom Hostname
            </label>
            <input
              type="text"
              required
              value={formValues.hostname}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("hostname", e.target.value);
              }}
              placeholder="go.brand.com"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              TLS Mode
            </label>
            <select
              value={formValues.tlsMode}
              onChange={function (e: React.ChangeEvent<HTMLSelectElement>) {
                updateField("tlsMode", e.target.value);
              }}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            >
              <option value="strict_tls_1_3">Strict TLS 1.3</option>
              <option value="tls_1_2_min">TLS 1.2 Minimum</option>
            </select>
          </div>
          <div className="flex flex-col justify-center gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700">
              <input
                type="checkbox"
                checked={formValues.autoRenewSsl}
                onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                  updateField("autoRenewSsl", e.target.checked);
                }}
                className="h-4 w-4 rounded border-neutral-300 text-neutral-900"
              />
              Auto-Cert SSL Renewal
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700">
              <input
                type="checkbox"
                checked={formValues.hstsEnabled}
                onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                  updateField("hstsEnabled", e.target.checked);
                }}
                className="h-4 w-4 rounded border-neutral-300 text-neutral-900"
              />
              Enforce HSTS
            </label>
          </div>
        </div>
      );
    }

    if (activeTab === "r29-f04") {
      return (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              QR Label
            </label>
            <input
              type="text"
              required
              value={formValues.qrLabel}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("qrLabel", e.target.value);
              }}
              placeholder="Packaging QR"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Fallback Web URL
            </label>
            <input
              type="url"
              required
              value={formValues.fallbackUrl}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("fallbackUrl", e.target.value);
              }}
              placeholder="https://example.com/app"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              iOS Deep Link
            </label>
            <input
              type="text"
              value={formValues.iosDeepLink}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("iosDeepLink", e.target.value);
              }}
              placeholder="myapp://open/promo"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              Android Deep Link
            </label>
            <input
              type="text"
              value={formValues.androidDeepLink}
              onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
                updateField("androidDeepLink", e.target.value);
              }}
              placeholder="intent://open/promo#Intent"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-700">
              ECC Level
            </label>
            <select
              value={formValues.errorCorrectionLevel}
              onChange={function (e: React.ChangeEvent<HTMLSelectElement>) {
                updateField("errorCorrectionLevel", e.target.value);
              }}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
            >
              <option value="L">L (7%)</option>
              <option value="M">M (15%)</option>
              <option value="Q">Q (25%)</option>
              <option value="H">H (30%)</option>
            </select>
          </div>
        </div>
      );
    }

    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <label className="mb-1 block text-xs font-medium text-neutral-700">
            Partner Name
          </label>
          <input
            type="text"
            required
            value={formValues.partnerName}
            onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
              updateField("partnerName", e.target.value);
            }}
            placeholder="Acme Creators"
            className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-neutral-700">
            Partner Code
          </label>
          <input
            type="text"
            required
            value={formValues.partnerCode}
            onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
              updateField("partnerCode", e.target.value);
            }}
            placeholder="ACME20"
            className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-neutral-700">
            Commission (bps)
          </label>
          <input
            type="number"
            min={50}
            max={9000}
            required
            value={formValues.commissionRateBps}
            onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
              updateField("commissionRateBps", e.target.value);
            }}
            className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-neutral-700">
            Payout Currency
          </label>
          <select
            value={formValues.payoutCurrency}
            onChange={function (e: React.ChangeEvent<HTMLSelectElement>) {
              updateField("payoutCurrency", e.target.value);
            }}
            className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
          >
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
            <option value="GBP">GBP</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-neutral-700">
            Hold Period (Days)
          </label>
          <input
            type="number"
            min={0}
            max={180}
            required
            value={formValues.holdPeriodDays}
            onChange={function (e: React.ChangeEvent<HTMLInputElement>) {
              updateField("holdPeriodDays", e.target.value);
            }}
            className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-neutral-900 focus:outline-none"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-neutral-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
              Edge Control Plane
            </h1>
            {renderHealthBadge()}
          </div>
          <p className="mt-1 text-sm text-neutral-500">
            Workspace{" "}
            <span className="font-mono font-medium text-neutral-700">
              {workspaceSlug}
            </span>{" "}
            &middot; Batch 1 Edge, Attribution, Domains, QR &amp; Affiliate APIs
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isLoading}
            onClick={function () {
              void fetchRecords(activeTab);
            }}
            className="inline-flex items-center gap-2 rounded-md border border-neutral-300 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-sm transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoading ? (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-neutral-300 border-t-neutral-700" />
            ) : null}
            Refresh
          </button>
        </div>
      </div>

      {/* 5 Feature Tabs */}
      <nav
        aria-label="Edge Control Features"
        className="flex gap-1.5 overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-100/80 p-1"
      >
        {FEATURE_TABS.map(function (tab) {
          var isActive = tab.key === activeTab;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={function () {
                setActiveTab(tab.key);
              }}
              className={
                isActive
                  ? "flex shrink-0 items-center gap-2 rounded-md bg-white px-3.5 py-2 text-sm font-medium text-neutral-900 shadow-sm transition"
                  : "flex shrink-0 items-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium text-neutral-600 transition hover:bg-white/60 hover:text-neutral-900"
              }
            >
              <span
                className={
                  isActive
                    ? "rounded bg-neutral-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white"
                    : "rounded bg-neutral-200 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-neutral-600"
                }
              >
                {tab.code}
              </span>
              <span>{tab.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Success Toast / Banner */}
      {successMessage ? (
        <div
          role="status"
          className="flex items-center justify-between gap-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <div className="flex items-center gap-2.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
            <span>{successMessage}</span>
          </div>
          <button
            type="button"
            onClick={function () {
              setSuccessMessage(null);
            }}
            className="text-xs font-medium text-emerald-700 underline hover:text-emerald-900"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Error Banner (401/403/409/429/503 + generic) */}
      {errorBanner ? (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="font-semibold text-rose-900">{errorBanner.title}</p>
            <p className="mt-0.5 text-rose-700">{errorBanner.message}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {errorBanner.statusCode === 409 ? (
              <button
                type="button"
                onClick={function () {
                  void fetchRecords(activeTab);
                }}
                className="rounded-md border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100"
              >
                Reload Latest
              </button>
            ) : null}
            <button
              type="button"
              onClick={function () {
                setErrorBanner(null);
              }}
              className="rounded-md px-2 py-1 text-xs font-medium text-rose-700 underline hover:text-rose-900"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {/* Create Form Card */}
      <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-neutral-900">
              {currentTab.code}: {currentTab.label}
            </h2>
            <p className="text-xs text-neutral-500">{currentTab.description}</p>
          </div>
          <code className="rounded bg-neutral-100 px-2 py-1 font-mono text-[11px] text-neutral-600">
            {currentTab.endpoint}
          </code>
        </div>

        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {renderCreateFields()}
          <div className="flex items-center justify-end gap-3 border-t border-neutral-100 pt-4">
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              ) : null}
              {isSubmitting ? "Creating..." : "Create " + currentTab.shortLabel}
            </button>
          </div>
        </form>
      </section>

      {/* Records List Card */}
      <section className="rounded-xl border border-neutral-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-neutral-900">
            Active &amp; Paused Records ({records.length})
          </h3>
          <span className="text-xs text-neutral-500">
            Optimistic locking enabled via{" "}
            <code className="font-mono text-neutral-700">expectedVersion</code>
          </span>
        </div>

        {isLoading ? (
          <div className="space-y-3 p-5" aria-busy="true">
            <div className="flex items-center gap-2.5 text-sm text-neutral-500">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-300 border-t-neutral-800" />
              Loading {currentTab.label.toLowerCase()}...
            </div>
            <div className="h-14 animate-pulse rounded-lg bg-neutral-100" />
            <div className="h-14 animate-pulse rounded-lg bg-neutral-100" />
            <div className="h-14 animate-pulse rounded-lg bg-neutral-100" />
          </div>
        ) : records.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-neutral-300 bg-neutral-50 font-mono text-xs font-semibold text-neutral-500">
              {currentTab.code}
            </div>
            <h4 className="text-sm font-semibold text-neutral-900">
              {currentTab.emptyTitle}
            </h4>
            <p className="mx-auto mt-1 max-w-md text-xs text-neutral-500">
              {currentTab.emptyDescription}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {records.map(function (record) {
              var isBusy = busyRecordId === record.id;
              var isActive = record.status === "active";
              return (
                <li
                  key={record.id}
                  className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-semibold text-neutral-900">
                        {record.title}
                      </p>
                      <span
                        className={
                          isActive
                            ? "inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
                            : "inline-flex items-center rounded-full border border-neutral-200 bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-600"
                        }
                      >
                        {record.status}
                      </span>
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-600">
                        v{record.version}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-neutral-500">
                      {record.subtitle}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500">
                      {record.meta.map(function (entry, idx) {
                        return (
                          <span key={record.id + "-m-" + String(idx)}>
                            {entry}
                          </span>
                        );
                      })}
                      <span>Updated: {formatTimestamp(record.updatedAt)}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={function () {
                        void handleToggleStatus(record);
                      }}
                      className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 shadow-sm transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isBusy ? "Saving..." : isActive ? "Pause" : "Activate"}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={function () {
                        void handleDeleteRecord(record);
                      }}
                      className="rounded-md border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

export default EdgeControlClient;
