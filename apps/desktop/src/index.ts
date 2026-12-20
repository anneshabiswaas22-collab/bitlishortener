export {
  buildRecordAad,
  computeRecordChecksum,
  EncryptedOfflineStore,
  OfflineStoreIntegrityError,
  type EncryptedEnvelope,
  type OfflineLinkRecord,
  type OfflineSyncState,
} from "./offline_store.js";

export {
  DeltaSyncWorker,
  type DeltaSyncOptions,
  type DeltaSyncReport,
  type PullDeltaResult,
  type PushMutationResult,
  type RemoteLinkSnapshot,
  type RemoteSyncTransport,
  type SyncConflictDiff,
  type SyncFieldDiff,
} from "./delta_sync_worker.js";

export {
  DESKTOP_IPC_PREFIX,
  NativeDesktopBridge,
  type DesktopIpcContext,
  type DesktopIpcMethod,
  type DesktopIpcRequest,
  type DesktopIpcResponse,
  type TrayStatus,
} from "./native_bridge.js";
