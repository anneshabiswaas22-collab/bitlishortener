import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";

export type OfflineSyncState =
  | "synced"
  | "pending_upsert"
  | "pending_delete"
  | "conflict";

export interface OfflineLinkRecord {
  id: string;
  tenantId: string;
  shortKey: string;
  destinationUrl: string;
  qrPayload: string;
  localVersion: number;
  serverVersion: number;
  syncState: OfflineSyncState;
  updatedAt: string;
  checksumSha256: string;
}

export interface EncryptedEnvelope {
  version: 1;
  algorithm: "aes-256-gcm";
  kdf: "hkdf-sha256";
  saltHex: string;
  ivHex: string;
  authTagHex: string;
  aad: string;
  ciphertextBase64: string;
}

export class OfflineStoreIntegrityError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OfflineStoreIntegrityError";
  }
}

const ALGORITHM = "aes-256-gcm";
const KDF = "hkdf-sha256";
const IV_LENGTH_BYTES = 12;
const SALT_LENGTH_BYTES = 16;
const KEY_LENGTH_BYTES = 32;
const SNAPSHOT_AAD = "snapshot:offline_store:v1";

function assertNonEmpty(value: string, fieldName: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${fieldName} must be a non-empty string`);
  }
}

export function buildRecordAad(tenantId: string, recordId: string): string {
  return `${tenantId}:${recordId}`;
}

export function computeRecordChecksum(
  record: Omit<OfflineLinkRecord, "checksumSha256">,
): string {
  const canonical = JSON.stringify({
    id: record.id,
    tenantId: record.tenantId,
    shortKey: record.shortKey,
    destinationUrl: record.destinationUrl,
    qrPayload: record.qrPayload,
    localVersion: record.localVersion,
    serverVersion: record.serverVersion,
    syncState: record.syncState,
    updatedAt: record.updatedAt,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  if (!isRecordObject(value)) {
    return false;
  }
  return (
    value["version"] === 1 &&
    value["algorithm"] === ALGORITHM &&
    value["kdf"] === KDF &&
    typeof value["saltHex"] === "string" &&
    typeof value["ivHex"] === "string" &&
    typeof value["authTagHex"] === "string" &&
    typeof value["aad"] === "string" &&
    typeof value["ciphertextBase64"] === "string"
  );
}

function isOfflineSyncState(value: unknown): value is OfflineSyncState {
  return (
    value === "synced" ||
    value === "pending_upsert" ||
    value === "pending_delete" ||
    value === "conflict"
  );
}

function isOfflineLinkRecord(value: unknown): value is OfflineLinkRecord {
  if (!isRecordObject(value)) {
    return false;
  }
  return (
    typeof value["id"] === "string" &&
    typeof value["tenantId"] === "string" &&
    typeof value["shortKey"] === "string" &&
    typeof value["destinationUrl"] === "string" &&
    typeof value["qrPayload"] === "string" &&
    typeof value["localVersion"] === "number" &&
    typeof value["serverVersion"] === "number" &&
    isOfflineSyncState(value["syncState"]) &&
    typeof value["updatedAt"] === "string" &&
    typeof value["checksumSha256"] === "string"
  );
}

export class EncryptedOfflineStore {
  private readonly masterKeyBytes: Buffer;
  private readonly entries: Map<string, EncryptedEnvelope> = new Map();

  constructor(masterKey: string) {
    assertNonEmpty(masterKey, "masterKey");
    this.masterKeyBytes = Buffer.from(masterKey, "utf8");
  }

  private deriveKey(salt: Buffer, aad: string): Buffer {
    const derived = hkdfSync(
      "sha256",
      this.masterKeyBytes,
      salt,
      Buffer.from(aad, "utf8"),
      KEY_LENGTH_BYTES,
    );
    return Buffer.from(derived);
  }

  private encryptPayload(plaintext: string, aad: string): EncryptedEnvelope {
    const salt = randomBytes(SALT_LENGTH_BYTES);
    const iv = randomBytes(IV_LENGTH_BYTES);
    const key = this.deriveKey(salt, aad);
    const cipher = createCipheriv(ALGORITHM, key, iv);
    cipher.setAAD(Buffer.from(aad, "utf8"));

    const ciphertext = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return {
      version: 1,
      algorithm: ALGORITHM,
      kdf: KDF,
      saltHex: salt.toString("hex"),
      ivHex: iv.toString("hex"),
      authTagHex: authTag.toString("hex"),
      aad,
      ciphertextBase64: ciphertext.toString("base64"),
    };
  }

  private decryptPayload(
    envelope: EncryptedEnvelope,
    expectedAad: string,
  ): string {
    if (envelope.aad !== expectedAad) {
      throw new OfflineStoreIntegrityError(
        `AAD mismatch: expected "${expectedAad}", got "${envelope.aad}"`,
      );
    }

    const salt = Buffer.from(envelope.saltHex, "hex");
    const iv = Buffer.from(envelope.ivHex, "hex");
    const authTag = Buffer.from(envelope.authTagHex, "hex");
    const ciphertext = Buffer.from(envelope.ciphertextBase64, "base64");

    if (
      salt.length !== SALT_LENGTH_BYTES ||
      iv.length !== IV_LENGTH_BYTES ||
      authTag.length !== 16
    ) {
      throw new OfflineStoreIntegrityError(
        "Corrupted encrypted envelope parameters",
      );
    }

    const key = this.deriveKey(salt, expectedAad);

    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv);
      decipher.setAAD(Buffer.from(expectedAad, "utf8"));
      decipher.setAuthTag(authTag);

      const plaintext = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      return plaintext.toString("utf8");
    } catch (error) {
      throw new OfflineStoreIntegrityError(
        `Failed to decrypt envelope for "${expectedAad}": authentication tag verification failed`,
        { cause: error },
      );
    }
  }

  put(record: OfflineLinkRecord): void {
    assertNonEmpty(record.tenantId, "record.tenantId");
    assertNonEmpty(record.id, "record.id");

    const normalized: OfflineLinkRecord = {
      id: record.id,
      tenantId: record.tenantId,
      shortKey: record.shortKey,
      destinationUrl: record.destinationUrl,
      qrPayload: record.qrPayload,
      localVersion: record.localVersion,
      serverVersion: record.serverVersion,
      syncState: record.syncState,
      updatedAt: record.updatedAt,
      checksumSha256:
        record.checksumSha256.trim().length > 0
          ? record.checksumSha256
          : computeRecordChecksum(record),
    };

    const aad = buildRecordAad(normalized.tenantId, normalized.id);
    const envelope = this.encryptPayload(JSON.stringify(normalized), aad);
    this.entries.set(aad, envelope);
  }

  get(tenantId: string, id: string): OfflineLinkRecord | null {
    assertNonEmpty(tenantId, "tenantId");
    assertNonEmpty(id, "id");

    const aad = buildRecordAad(tenantId, id);
    const envelope = this.entries.get(aad);
    if (!envelope) {
      return null;
    }

    const plaintext = this.decryptPayload(envelope, aad);
    let parsed: unknown;
    try {
      parsed = JSON.parse(plaintext);
    } catch (error) {
      throw new OfflineStoreIntegrityError(
        `Decrypted payload for "${aad}" is not valid JSON`,
        { cause: error },
      );
    }

    if (!isOfflineLinkRecord(parsed)) {
      throw new OfflineStoreIntegrityError(
        `Decrypted payload for "${aad}" does not match OfflineLinkRecord schema`,
      );
    }

    if (parsed.tenantId !== tenantId || parsed.id !== id) {
      throw new OfflineStoreIntegrityError(
        `Tenant/record binding mismatch for "${aad}"`,
      );
    }

    return parsed;
  }

  list(tenantId: string): OfflineLinkRecord[] {
    assertNonEmpty(tenantId, "tenantId");
    const prefix = `${tenantId}:`;
    const records: OfflineLinkRecord[] = [];

    for (const key of this.entries.keys()) {
      if (!key.startsWith(prefix)) {
        continue;
      }
      const recordId = key.slice(prefix.length);
      const record = this.get(tenantId, recordId);
      if (record) {
        records.push(record);
      }
    }

    return records;
  }

  delete(tenantId: string, id: string): boolean {
    assertNonEmpty(tenantId, "tenantId");
    assertNonEmpty(id, "id");
    const aad = buildRecordAad(tenantId, id);
    return this.entries.delete(aad);
  }

  getPendingMutations(tenantId: string): OfflineLinkRecord[] {
    return this.list(tenantId).filter(
      (record) =>
        record.syncState === "pending_upsert" ||
        record.syncState === "pending_delete",
    );
  }

  markSynced(
    tenantId: string,
    id: string,
    serverVersion: number,
  ): OfflineLinkRecord | null {
    const existing = this.get(tenantId, id);
    if (!existing) {
      return null;
    }

    const updatedWithoutChecksum: Omit<OfflineLinkRecord, "checksumSha256"> = {
      id: existing.id,
      tenantId: existing.tenantId,
      shortKey: existing.shortKey,
      destinationUrl: existing.destinationUrl,
      qrPayload: existing.qrPayload,
      localVersion: existing.localVersion,
      serverVersion,
      syncState: "synced",
      updatedAt: new Date().toISOString(),
    };

    const updated: OfflineLinkRecord = {
      ...updatedWithoutChecksum,
      checksumSha256: computeRecordChecksum(updatedWithoutChecksum),
    };

    this.put(updated);
    return updated;
  }

  exportEncryptedSnapshot(): string {
    const serializedEntries: Array<[string, EncryptedEnvelope]> = Array.from(
      this.entries.entries(),
    );
    const envelope = this.encryptPayload(
      JSON.stringify(serializedEntries),
      SNAPSHOT_AAD,
    );
    return JSON.stringify(envelope);
  }

  importEncryptedSnapshot(snapshot: string): void {
    let parsedEnvelope: unknown;
    try {
      parsedEnvelope = JSON.parse(snapshot);
    } catch (error) {
      throw new OfflineStoreIntegrityError("Snapshot is not valid JSON", {
        cause: error,
      });
    }

    if (!isEncryptedEnvelope(parsedEnvelope)) {
      throw new OfflineStoreIntegrityError(
        "Snapshot does not match EncryptedEnvelope format",
      );
    }

    const plaintext = this.decryptPayload(parsedEnvelope, SNAPSHOT_AAD);
    let parsedEntries: unknown;
    try {
      parsedEntries = JSON.parse(plaintext);
    } catch (error) {
      throw new OfflineStoreIntegrityError(
        "Decrypted snapshot payload is not valid JSON",
        { cause: error },
      );
    }

    if (!Array.isArray(parsedEntries)) {
      throw new OfflineStoreIntegrityError(
        "Decrypted snapshot entries must be an array",
      );
    }

    const nextEntries = new Map<string, EncryptedEnvelope>();
    for (const entry of parsedEntries) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        typeof entry[0] !== "string" ||
        !isEncryptedEnvelope(entry[1])
      ) {
        throw new OfflineStoreIntegrityError(
          "Decrypted snapshot contains an invalid encrypted entry",
        );
      }

      const [key, envelope] = entry;
      if (envelope.aad !== key) {
        throw new OfflineStoreIntegrityError(
          `Snapshot entry AAD mismatch for key "${key}"`,
        );
      }
      nextEntries.set(key, envelope);
    }

    this.entries.clear();
    for (const [key, envelope] of nextEntries.entries()) {
      this.entries.set(key, envelope);
    }
  }
}
