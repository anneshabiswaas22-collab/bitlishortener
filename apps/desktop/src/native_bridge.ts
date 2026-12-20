import { createHash } from "node:crypto";
import type { DeltaSyncReport, DeltaSyncWorker } from "./delta_sync_worker.js";
import {
  computeRecordChecksum,
  type EncryptedOfflineStore,
  type OfflineLinkRecord,
} from "./offline_store.js";

export const DESKTOP_IPC_PREFIX =
  "invoke://local/standalone_desktop_app_dub_quick_link_qr_tray_de";

export type DesktopIpcMethod =
  | "create_quick_link"
  | "generate_qr_payload"
  | "list_offline_links"
  | "trigger_delta_sync"
  | "get_tray_status"
  | "resolve_conflict";

export interface DesktopIpcContext {
  tenantId: string;
  airGapped?: boolean;
}

export interface DesktopIpcRequest {
  uri: string;
  payload: Record<string, unknown>;
  context: DesktopIpcContext;
}

export interface DesktopIpcResponse<T> {
  ok: boolean;
  method: DesktopIpcMethod | "unknown";
  data?: T;
  error?: string;
  degradedOffline: boolean;
}

export interface TrayStatus {
  tenantId: string;
  totalLinks: number;
  pendingMutations: number;
  conflicts: number;
  airGapped: boolean;
  lastSyncedAt: string | null;
}

const VALID_METHODS: ReadonlySet<DesktopIpcMethod> = new Set([
  "create_quick_link",
  "generate_qr_payload",
  "list_offline_links",
  "trigger_delta_sync",
  "get_tray_status",
  "resolve_conflict",
]);

function generateDeterministicQrSvg(data: string): string {
  const digest = createHash("sha256").update(data, "utf8").digest();
  const size = 21;
  const rects: string[] = [];

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const bitIndex = (row * size + col) % (digest.length * 8);
      const byte = digest[Math.floor(bitIndex / 8)] ?? 0;
      const isFinder =
        (row < 7 && col < 7) ||
        (row < 7 && col >= size - 7) ||
        (row >= size - 7 && col < 7);
      const isSet = isFinder || ((byte >> bitIndex % 8) & 1) === 1;
      if (isSet) {
        rects.push(
          `<rect x="${col}" y="${row}" width="1" height="1" fill="#000"/>`,
        );
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" data-qr-hash="${digest.toString("hex").slice(0, 16)}">${rects.join("")}</svg>`;
}

function deriveShortKey(destinationUrl: string, tenantId: string): string {
  return createHash("sha256")
    .update(`${tenantId}:${destinationUrl}`, "utf8")
    .digest("base64url")
    .slice(0, 8);
}

function isValidMethod(method: string): method is DesktopIpcMethod {
  return VALID_METHODS.has(method as DesktopIpcMethod);
}

function parseIpcMethod(uri: string): DesktopIpcMethod | null {
  const prefixWithSlash = `${DESKTOP_IPC_PREFIX}/`;
  if (!uri.startsWith(prefixWithSlash)) {
    return null;
  }
  const method = uri.slice(prefixWithSlash.length);
  return isValidMethod(method) ? method : null;
}

export class NativeDesktopBridge {
  private readonly store: EncryptedOfflineStore;
  private readonly syncWorker: DeltaSyncWorker | undefined;
  private readonly lastSyncedByTenant: Map<string, string> = new Map();

  constructor(store: EncryptedOfflineStore, syncWorker?: DeltaSyncWorker) {
    this.store = store;
    this.syncWorker = syncWorker;
  }

  async invoke<T>(
    uri: string,
    payload: Record<string, unknown>,
    context: DesktopIpcContext,
  ): Promise<DesktopIpcResponse<T>> {
    const airGapped = Boolean(context.airGapped);
    const method = parseIpcMethod(uri);

    if (!method) {
      return {
        ok: false,
        method: "unknown",
        error: `Invalid IPC URI "${uri}". Expected prefix "${DESKTOP_IPC_PREFIX}/<method>"`,
        degradedOffline: airGapped,
      };
    }

    if (
      typeof context.tenantId !== "string" ||
      context.tenantId.trim().length === 0
    ) {
      return {
        ok: false,
        method,
        error: "Missing required tenantId in IPC context",
        degradedOffline: airGapped,
      };
    }

    if (
      payload["tenantId"] !== undefined &&
      payload["tenantId"] !== context.tenantId
    ) {
      return {
        ok: false,
        method,
        error: "Cross-tenant IPC access denied",
        degradedOffline: airGapped,
      };
    }

    try {
      switch (method) {
        case "create_quick_link": {
          const result = this.handleCreateQuickLink(payload, context.tenantId);
          return {
            ok: true,
            method,
            data: result as T,
            degradedOffline: airGapped,
          };
        }
        case "generate_qr_payload": {
          const result = this.handleGenerateQrPayload(
            payload,
            context.tenantId,
          );
          return {
            ok: true,
            method,
            data: result as T,
            degradedOffline: airGapped,
          };
        }
        case "list_offline_links": {
          const links = this.store.list(context.tenantId);
          return {
            ok: true,
            method,
            data: links as T,
            degradedOffline: airGapped,
          };
        }
        case "trigger_delta_sync": {
          const report = await this.handleTriggerDeltaSync(
            context.tenantId,
            airGapped,
          );
          return {
            ok: true,
            method,
            data: report as T,
            degradedOffline: report.degradedOffline,
          };
        }
        case "get_tray_status": {
          const status = this.handleGetTrayStatus(context.tenantId, airGapped);
          return {
            ok: true,
            method,
            data: status as T,
            degradedOffline: airGapped,
          };
        }
        case "resolve_conflict": {
          const resolved = await this.handleResolveConflict(
            payload,
            context.tenantId,
          );
          return {
            ok: true,
            method,
            data: resolved as T,
            degradedOffline: airGapped,
          };
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        method,
        error: message,
        degradedOffline: airGapped,
      };
    }
  }

  private handleCreateQuickLink(
    payload: Record<string, unknown>,
    tenantId: string,
  ): OfflineLinkRecord {
    const rawDestination = payload["destinationUrl"];
    if (
      typeof rawDestination !== "string" ||
      rawDestination.trim().length === 0
    ) {
      throw new Error("destinationUrl is required");
    }

    const destinationUrl = rawDestination.trim();
    const rawShortKey = payload["shortKey"];
    const shortKey =
      typeof rawShortKey === "string" && rawShortKey.trim().length > 0
        ? rawShortKey.trim()
        : deriveShortKey(destinationUrl, tenantId);

    const rawId = payload["id"];
    const id =
      typeof rawId === "string" && rawId.trim().length > 0
        ? rawId.trim()
        : `lnk_${shortKey}`;

    const qrPayload = generateDeterministicQrSvg(
      `${shortKey}:${destinationUrl}`,
    );
    const base: Omit<OfflineLinkRecord, "checksumSha256"> = {
      id,
      tenantId,
      shortKey,
      destinationUrl,
      qrPayload,
      localVersion: 1,
      serverVersion: 0,
      syncState: "pending_upsert",
      updatedAt: new Date().toISOString(),
    };

    const record: OfflineLinkRecord = {
      ...base,
      checksumSha256: computeRecordChecksum(base),
    };

    this.store.put(record);
    return record;
  }

  private handleGenerateQrPayload(
    payload: Record<string, unknown>,
    tenantId: string,
  ): { qrPayload: string; data: string } {
    const rawLinkId = payload["linkId"];
    if (typeof rawLinkId === "string" && rawLinkId.trim().length > 0) {
      const record = this.store.get(tenantId, rawLinkId.trim());
      if (!record) {
        throw new Error(`Link "${rawLinkId}" not found for tenant`);
      }
      const data = `${record.shortKey}:${record.destinationUrl}`;
      return { qrPayload: generateDeterministicQrSvg(data), data };
    }

    const rawUrl = payload["destinationUrl"];
    if (typeof rawUrl === "string" && rawUrl.trim().length > 0) {
      const data = rawUrl.trim();
      return { qrPayload: generateDeterministicQrSvg(data), data };
    }

    throw new Error("Either linkId or destinationUrl is required");
  }

  private async handleTriggerDeltaSync(
    tenantId: string,
    airGapped: boolean,
  ): Promise<DeltaSyncReport> {
    if (!this.syncWorker) {
      return {
        pushed: 0,
        pulled: 0,
        conflicts: [],
        degradedOffline: true,
        syncedAt: new Date().toISOString(),
      };
    }

    const report = await this.syncWorker.sync(tenantId, { airGapped });
    if (!report.degradedOffline) {
      this.lastSyncedByTenant.set(tenantId, report.syncedAt);
    }
    return report;
  }

  private handleGetTrayStatus(
    tenantId: string,
    airGapped: boolean,
  ): TrayStatus {
    const links = this.store.list(tenantId);
    const pendingMutations = links.filter(
      (link) =>
        link.syncState === "pending_upsert" ||
        link.syncState === "pending_delete",
    ).length;
    const conflicts = links.filter(
      (link) => link.syncState === "conflict",
    ).length;

    return {
      tenantId,
      totalLinks: links.length,
      pendingMutations,
      conflicts,
      airGapped,
      lastSyncedAt: this.lastSyncedByTenant.get(tenantId) ?? null,
    };
  }

  private async handleResolveConflict(
    payload: Record<string, unknown>,
    tenantId: string,
  ): Promise<OfflineLinkRecord | null> {
    const recordId = payload["recordId"];
    const resolution = payload["resolution"];

    if (typeof recordId !== "string" || recordId.trim().length === 0) {
      throw new Error("recordId is required");
    }
    if (resolution !== "local_wins" && resolution !== "remote_wins") {
      throw new Error('resolution must be "local_wins" or "remote_wins"');
    }

    if (this.syncWorker) {
      return this.syncWorker.resolveConflict(tenantId, recordId, resolution);
    }

    const local = this.store.get(tenantId, recordId);
    if (!local) {
      return null;
    }

    const base: Omit<OfflineLinkRecord, "checksumSha256"> = {
      id: local.id,
      tenantId: local.tenantId,
      shortKey: local.shortKey,
      destinationUrl: local.destinationUrl,
      qrPayload: local.qrPayload,
      localVersion: local.localVersion + 1,
      serverVersion: local.serverVersion,
      syncState: resolution === "local_wins" ? "pending_upsert" : "synced",
      updatedAt: new Date().toISOString(),
    };
    const updated: OfflineLinkRecord = {
      ...base,
      checksumSha256: computeRecordChecksum(base),
    };
    this.store.put(updated);
    return updated;
  }
}
