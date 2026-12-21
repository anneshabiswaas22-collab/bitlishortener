-- R29 batch 8 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_regional_shard_directory_f36` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `shardKey` VARCHAR(191) NOT NULL,
    `homeRegion` VARCHAR(191) NOT NULL,
    `replicationMode` VARCHAR(191) NOT NULL DEFAULT 'active-active',
    `ttfbBudgetMs` INTEGER NOT NULL DEFAULT 80,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_regional_shard_directory_f36_tenantId_status__idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_regional_shard_directory_f36_tenantId_shardKe_key`(`tenantId`, `shardKey`),
    UNIQUE INDEX `bitlishortener_regional_shard_directory_f36_tenantId_idempot_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_ecosystem_federation_links_f37` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `federationKey` VARCHAR(191) NOT NULL,
    `partnerOrgId` VARCHAR(191) NOT NULL,
    `handshakeState` VARCHAR(191) NOT NULL DEFAULT 'proposed',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_ecosystem_federation_links_f37_tenantId_statu_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_ecosystem_federation_links_f37_tenantId_feder_key`(`tenantId`, `federationKey`),
    UNIQUE INDEX `bitlishortener_ecosystem_federation_links_f37_tenantId_idemp_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_web_workspace_sessions_f38` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `sessionKey` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `shellVersion` VARCHAR(191) NOT NULL DEFAULT '1.0.0',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_web_workspace_sessions_f38_tenantId_status_up_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_web_workspace_sessions_f38_tenantId_sessionKe_key`(`tenantId`, `sessionKey`),
    UNIQUE INDEX `bitlishortener_web_workspace_sessions_f38_tenantId_idempoten_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_desktop_sync_state_f39` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `deviceId` VARCHAR(191) NOT NULL,
    `lastSeq` INTEGER NOT NULL DEFAULT 0,
    `airGappedMode` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_desktop_sync_state_f39_tenantId_status_update_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_desktop_sync_state_f39_tenantId_deviceId_key`(`tenantId`, `deviceId`),
    UNIQUE INDEX `bitlishortener_desktop_sync_state_f39_tenantId_idempotencyKe_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_platform_integration_bindings_f40` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `bindingKey` VARCHAR(191) NOT NULL,
    `platformId` VARCHAR(191) NOT NULL,
    `bindingStatus` VARCHAR(191) NOT NULL DEFAULT 'standalone',
    `zedToken` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_platform_integration_bindings_f40_tenantId_st_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_platform_integration_bindings_f40_tenantId_bi_key`(`tenantId`, `bindingKey`),
    UNIQUE INDEX `bitlishortener_platform_integration_bindings_f40_tenantId_id_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
