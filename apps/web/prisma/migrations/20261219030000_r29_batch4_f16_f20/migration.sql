-- R29 batch 4 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_sdk_contracts_f16` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `contractKey` VARCHAR(191) NOT NULL,
    `specVersion` VARCHAR(191) NOT NULL,
    `protocol` VARCHAR(191) NOT NULL,
    `compatibility` VARCHAR(191) NOT NULL DEFAULT 'backward_compatible',
    `status` VARCHAR(191) NOT NULL DEFAULT 'frozen',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_sdk_contracts_f16_tenantId_status_updatedAt_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_sdk_contracts_f16_tenantId_contractKey_specVe_key`(`tenantId`, `contractKey`, `specVersion`),
    UNIQUE INDEX `bitlishortener_sdk_contracts_f16_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_storage_partitions_f17` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `partitionKey` VARCHAR(191) NOT NULL,
    `storageTier` VARCHAR(191) NOT NULL,
    `backupState` VARCHAR(191) NOT NULL DEFAULT 'scheduled',
    `checksumSha256` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_storage_partitions_f17_tenantId_backupState_u_idx`(`tenantId`, `backupState`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_storage_partitions_f17_tenantId_partitionKey_key`(`tenantId`, `partitionKey`),
    UNIQUE INDEX `bitlishortener_storage_partitions_f17_tenantId_idempotencyKe_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_e2ee_vault_records_f18` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `secretSlug` VARCHAR(191) NOT NULL,
    `keyVersion` INTEGER NOT NULL DEFAULT 1,
    `cipherSuite` VARCHAR(191) NOT NULL DEFAULT 'aes-256-gcm',
    `status` VARCHAR(191) NOT NULL DEFAULT 'sealed',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_e2ee_vault_records_f18_tenantId_status_update_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_e2ee_vault_records_f18_tenantId_secretSlug_key`(`tenantId`, `secretSlug`),
    UNIQUE INDEX `bitlishortener_e2ee_vault_records_f18_tenantId_idempotencyKe_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_importer_jobs_f19` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `sourceProvider` VARCHAR(191) NOT NULL,
    `templateSlug` VARCHAR(191) NOT NULL,
    `importedCount` INTEGER NOT NULL DEFAULT 0,
    `failedCount` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_importer_jobs_f19_tenantId_sourceProvider_upd_idx`(`tenantId`, `sourceProvider`, `updatedAt`),
    INDEX `bitlishortener_importer_jobs_f19_tenantId_status_updatedAt_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_importer_jobs_f19_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_billing_usage_ledgers_f20` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `meterName` VARCHAR(191) NOT NULL,
    `planTier` VARCHAR(191) NOT NULL DEFAULT 'pro',
    `units` INTEGER NOT NULL DEFAULT 0,
    `unitPriceCents` INTEGER NOT NULL DEFAULT 0,
    `totalCents` INTEGER NOT NULL DEFAULT 0,
    `billingState` VARCHAR(191) NOT NULL DEFAULT 'recorded',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_billing_usage_ledgers_f20_tenantId_meterName__idx`(`tenantId`, `meterName`, `updatedAt`),
    INDEX `bitlishortener_billing_usage_ledgers_f20_tenantId_billingSta_idx`(`tenantId`, `billingState`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_billing_usage_ledgers_f20_tenantId_idempotenc_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
