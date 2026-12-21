-- R29 batch 7 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_deployment_release_meta_f31` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `releaseKey` VARCHAR(191) NOT NULL,
    `chartVersion` VARCHAR(191) NOT NULL,
    `airGapped` BOOLEAN NOT NULL DEFAULT true,
    `reconcileState` VARCHAR(191) NOT NULL DEFAULT 'staged',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_deployment_release_meta_f31_tenantId_status_u_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_deployment_release_meta_f31_tenantId_releaseK_key`(`tenantId`, `releaseKey`),
    UNIQUE INDEX `bitlishortener_deployment_release_meta_f31_tenantId_idempote_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_installed_extensions_f32` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `pluginKey` VARCHAR(191) NOT NULL,
    `hookEvent` VARCHAR(191) NOT NULL,
    `sandboxTier` VARCHAR(191) NOT NULL DEFAULT 'isolate',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_installed_extensions_f32_tenantId_status_upda_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_installed_extensions_f32_tenantId_pluginKey_key`(`tenantId`, `pluginKey`),
    UNIQUE INDEX `bitlishortener_installed_extensions_f32_tenantId_idempotency_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_i18n_override_bundles_f33` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `bundleKey` VARCHAR(191) NOT NULL,
    `locale` VARCHAR(191) NOT NULL DEFAULT 'en-US',
    `direction` VARCHAR(191) NOT NULL DEFAULT 'ltr',
    `regionCode` VARCHAR(191) NOT NULL DEFAULT 'US',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_i18n_override_bundles_f33_tenantId_status_upd_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_i18n_override_bundles_f33_tenantId_bundleKey_key`(`tenantId`, `bundleKey`),
    UNIQUE INDEX `bitlishortener_i18n_override_bundles_f33_tenantId_idempotenc_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_mobile_sync_cursors_f34` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `deviceKey` VARCHAR(191) NOT NULL,
    `cursorSeq` INTEGER NOT NULL DEFAULT 0,
    `pushEnabled` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_mobile_sync_cursors_f34_tenantId_status_updat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_mobile_sync_cursors_f34_tenantId_deviceKey_key`(`tenantId`, `deviceKey`),
    UNIQUE INDEX `bitlishortener_mobile_sync_cursors_f34_tenantId_idempotencyK_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_autonomous_agent_runs_f35` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `runKey` VARCHAR(191) NOT NULL,
    `domainScope` VARCHAR(191) NOT NULL,
    `runState` VARCHAR(191) NOT NULL DEFAULT 'planned',
    `maxSteps` INTEGER NOT NULL DEFAULT 8,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_autonomous_agent_runs_f35_tenantId_status_upd_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_autonomous_agent_runs_f35_tenantId_runKey_key`(`tenantId`, `runKey`),
    UNIQUE INDEX `bitlishortener_autonomous_agent_runs_f35_tenantId_idempotenc_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
