import {
  computeRecordChecksum,
  type EncryptedOfflineStore,
  type OfflineLinkRecord,
} from "./offline_store.js";

export interface RemoteLinkSnapshot {
  id: string;
  tenantId: string;
  shortKey: string;
  destinationUrl: string;
  qrPayload: string;
  serverVersion: number;
  deleted?: boolean;
  updatedAt: string;
}

export interface SyncFieldDiff {
  field: string;
  localValue: unknown;
  remoteValue: unknown;
}

export interface SyncConflictDiff {
  recordId: string;
  localVersion: number;
  remoteVersion: number;
  fieldDiffs: SyncFieldDiff[];
  resolution: "manual_required" | "local_wins" | "remote_wins";
}

export interface DeltaSyncReport {
  pushed: number;
  pulled: number;
  conflicts: SyncConflictDiff[];
  degradedOffline: boolean;
  syncedAt: string;
}

export interface PushMutationResult {
  accepted: boolean;
  serverVersion?: number;
  remoteSnapshot?: RemoteLinkSnapshot;
}

export interface PullDeltaResult {
  snapshots: RemoteLinkSnapshot[];
  nextCursor: string | null;
}

export interface RemoteSyncTransport {
  pushMutation(
    tenantId: string,
    record: OfflineLinkRecord,
  ): Promise<PushMutationResult>;
  pullDelta(
    tenantId: string,
    sinceCursor: string | null,
  ): Promise<PullDeltaResult>;
}

export interface DeltaSyncOptions {
  airGapped?: boolean;
  conflictStrategy?: "manual_required" | "local_wins" | "remote_wins";
}

function buildConflictDiff(
  local: OfflineLinkRecord,
  remote: RemoteLinkSnapshot,
  resolution: "manual_required" | "local_wins" | "remote_wins",
): SyncConflictDiff {
  const fieldDiffs: SyncFieldDiff[] = [];

  if (local.shortKey !== remote.shortKey) {
    fieldDiffs.push({
      field: "shortKey",
      localValue: local.shortKey,
      remoteValue: remote.shortKey,
    });
  }
  if (local.destinationUrl !== remote.destinationUrl) {
    fieldDiffs.push({
      field: "destinationUrl",
      localValue: local.destinationUrl,
      remoteValue: remote.destinationUrl,
    });
  }
  if (local.qrPayload !== remote.qrPayload) {
    fieldDiffs.push({
      field: "qrPayload",
      localValue: local.qrPayload,
      remoteValue: remote.qrPayload,
    });
  }

  const localDeleted = local.syncState === "pending_delete";
  const remoteDeleted = Boolean(remote.deleted);
  if (localDeleted !== remoteDeleted) {
    fieldDiffs.push({
      field: "deleted",
      localValue: localDeleted,
      remoteValue: remoteDeleted,
    });
  }

  return {
    recordId: local.id,
    localVersion: local.localVersion,
    remoteVersion: remote.serverVersion,
    fieldDiffs,
    resolution,
  };
}

function fromRemoteSnapshot(remote: RemoteLinkSnapshot): OfflineLinkRecord {
  const base: Omit<OfflineLinkRecord, "checksumSha256"> = {
    id: remote.id,
    tenantId: remote.tenantId,
    shortKey: remote.shortKey,
    destinationUrl: remote.destinationUrl,
    qrPayload: remote.qrPayload,
    localVersion: remote.serverVersion,
    serverVersion: remote.serverVersion,
    syncState: "synced",
    updatedAt: remote.updatedAt,
  };
  return {
    ...base,
    checksumSha256: computeRecordChecksum(base),
  };
}

export class DeltaSyncWorker {
  private readonly store: EncryptedOfflineStore;
  private readonly transport: RemoteSyncTransport;
  private readonly cursors: Map<string, string | null> = new Map();
  private readonly pendingRemoteSnapshots: Map<string, RemoteLinkSnapshot> =
    new Map();

  constructor(store: EncryptedOfflineStore, transport: RemoteSyncTransport) {
    this.store = store;
    this.transport = transport;
  }

  async sync(
    tenantId: string,
    options: DeltaSyncOptions = {},
  ): Promise<DeltaSyncReport> {
    const syncedAt = new Date().toISOString();
    const strategy = options.conflictStrategy ?? "manual_required";

    if (options.airGapped) {
      return {
        pushed: 0,
        pulled: 0,
        conflicts: [],
        degradedOffline: true,
        syncedAt,
      };
    }

    let pushed = 0;
    let pulled = 0;
    const conflicts: SyncConflictDiff[] = [];
    const seenConflictIds = new Set<string>();

    try {
      const pendingMutations = this.store.getPendingMutations(tenantId);
      for (const localRecord of pendingMutations) {
        const pushResult = await this.transport.pushMutation(
          tenantId,
          localRecord,
        );
        if (pushResult.accepted) {
          if (localRecord.syncState === "pending_delete") {
            this.store.delete(tenantId, localRecord.id);
          } else {
            const nextVersion =
              pushResult.serverVersion ?? localRecord.serverVersion + 1;
            this.store.markSynced(tenantId, localRecord.id, nextVersion);
          }
          pushed += 1;
        } else if (pushResult.remoteSnapshot) {
          const conflict = this.handleConflict(
            localRecord,
            pushResult.remoteSnapshot,
            strategy,
          );
          conflicts.push(conflict);
          seenConflictIds.add(localRecord.id);
          if (strategy === "local_wins") {
            pushed += 1;
          } else if (strategy === "remote_wins") {
            pulled += 1;
          }
        }
      }

      const currentCursor = this.cursors.get(tenantId) ?? null;
      const pullResult = await this.transport.pullDelta(
        tenantId,
        currentCursor,
      );

      for (const remote of pullResult.snapshots) {
        if (remote.tenantId !== tenantId) {
          continue;
        }
        if (seenConflictIds.has(remote.id)) {
          continue;
        }

        const local = this.store.get(tenantId, remote.id);
        if (!local) {
          if (!remote.deleted) {
            this.store.put(fromRemoteSnapshot(remote));
            pulled += 1;
          }
          continue;
        }

        const isLocalDirty = local.syncState !== "synced";
        if (isLocalDirty && remote.serverVersion !== local.serverVersion) {
          const conflict = this.handleConflict(local, remote, strategy);
          conflicts.push(conflict);
          if (strategy === "remote_wins") {
            pulled += 1;
          }
          continue;
        }

        if (remote.deleted) {
          this.store.delete(tenantId, remote.id);
          pulled += 1;
        } else if (remote.serverVersion >= local.serverVersion) {
          this.store.put(fromRemoteSnapshot(remote));
          pulled += 1;
        }
      }

      this.cursors.set(tenantId, pullResult.nextCursor);

      return {
        pushed,
        pulled,
        conflicts,
        degradedOffline: false,
        syncedAt: new Date().toISOString(),
      };
    } catch {
      return {
        pushed,
        pulled,
        conflicts,
        degradedOffline: true,
        syncedAt: new Date().toISOString(),
      };
    }
  }

  private handleConflict(
    local: OfflineLinkRecord,
    remote: RemoteLinkSnapshot,
    resolution: "manual_required" | "local_wins" | "remote_wins",
  ): SyncConflictDiff {
    const diff = buildConflictDiff(local, remote, resolution);
    const conflictKey = `${local.tenantId}:${local.id}`;

    if (resolution === "manual_required") {
      this.pendingRemoteSnapshots.set(conflictKey, remote);
      const base: Omit<OfflineLinkRecord, "checksumSha256"> = {
        id: local.id,
        tenantId: local.tenantId,
        shortKey: local.shortKey,
        destinationUrl: local.destinationUrl,
        qrPayload: local.qrPayload,
        localVersion: local.localVersion,
        serverVersion: remote.serverVersion,
        syncState: "conflict",
        updatedAt: new Date().toISOString(),
      };
      this.store.put({
        ...base,
        checksumSha256: computeRecordChecksum(base),
      });
    } else if (resolution === "remote_wins") {
      this.pendingRemoteSnapshots.delete(conflictKey);
      if (remote.deleted) {
        this.store.delete(local.tenantId, local.id);
      } else {
        this.store.put(fromRemoteSnapshot(remote));
      }
    } else {
      this.pendingRemoteSnapshots.delete(conflictKey);
      const base: Omit<OfflineLinkRecord, "checksumSha256"> = {
        id: local.id,
        tenantId: local.tenantId,
        shortKey: local.shortKey,
        destinationUrl: local.destinationUrl,
        qrPayload: local.qrPayload,
        localVersion: local.localVersion + 1,
        serverVersion: remote.serverVersion,
        syncState: "pending_upsert",
        updatedAt: new Date().toISOString(),
      };
      this.store.put({
        ...base,
        checksumSha256: computeRecordChecksum(base),
      });
    }

    return diff;
  }

  async resolveConflict(
    tenantId: string,
    recordId: string,
    resolution: "local_wins" | "remote_wins",
  ): Promise<OfflineLinkRecord | null> {
    const local = this.store.get(tenantId, recordId);
    if (!local) {
      return null;
    }

    const conflictKey = `${tenantId}:${recordId}`;
    const remote = this.pendingRemoteSnapshots.get(conflictKey);

    if (resolution === "remote_wins" && remote) {
      this.pendingRemoteSnapshots.delete(conflictKey);
      if (remote.deleted) {
        this.store.delete(tenantId, recordId);
        return null;
      }
      const applied = fromRemoteSnapshot(remote);
      this.store.put(applied);
      return applied;
    }

    this.pendingRemoteSnapshots.delete(conflictKey);
    const updatedBase: Omit<OfflineLinkRecord, "checksumSha256"> = {
      id: local.id,
      tenantId: local.tenantId,
      shortKey: local.shortKey,
      destinationUrl: local.destinationUrl,
      qrPayload: local.qrPayload,
      localVersion: local.localVersion + 1,
      serverVersion: remote ? remote.serverVersion : local.serverVersion,
      syncState: "pending_upsert",
      updatedAt: new Date().toISOString(),
    };
    const updated: OfflineLinkRecord = {
      ...updatedBase,
      checksumSha256: computeRecordChecksum(updatedBase),
    };
    this.store.put(updated);
    return updated;
  }
}
