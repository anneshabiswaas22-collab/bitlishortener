-- R29 batch 6 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_comms_delivery_log_f26` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `messageKey` VARCHAR(191) NOT NULL,
    `senderDomain` VARCHAR(191) NOT NULL,
    `dkimSelector` VARCHAR(191) NOT NULL DEFAULT 's1',
    `direction` VARCHAR(191) NOT NULL DEFAULT 'outbound',
    `deliveryState` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_comms_delivery_log_f26_tenantId_status_update_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_comms_delivery_log_f26_tenantId_messageKey_key`(`tenantId`, `messageKey`),
    UNIQUE INDEX `bitlishortener_comms_delivery_log_f26_tenantId_idempotencyKe_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_enterprise_scim_sync_f27` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `connectionKey` VARCHAR(191) NOT NULL,
    `protocol` VARCHAR(191) NOT NULL DEFAULT 'oidc',
    `scimGroupId` VARCHAR(191) NOT NULL,
    `mappedRole` VARCHAR(191) NOT NULL DEFAULT 'member',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_enterprise_scim_sync_f27_tenantId_status_upda_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_enterprise_scim_sync_f27_tenantId_connectionK_key`(`tenantId`, `connectionKey`),
    UNIQUE INDEX `bitlishortener_enterprise_scim_sync_f27_tenantId_idempotency_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_graph_sync_entities_f28` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `entityKey` VARCHAR(191) NOT NULL,
    `entityType` VARCHAR(191) NOT NULL DEFAULT 'concept',
    `hopDepth` INTEGER NOT NULL DEFAULT 2,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_graph_sync_entities_f28_tenantId_status_updat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_graph_sync_entities_f28_tenantId_entityKey_key`(`tenantId`, `entityKey`),
    UNIQUE INDEX `bitlishortener_graph_sync_entities_f28_tenantId_idempotencyK_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_audio_media_sessions_f29` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `sessionKey` VARCHAR(191) NOT NULL,
    `locale` VARCHAR(191) NOT NULL DEFAULT 'en-US',
    `codec` VARCHAR(191) NOT NULL DEFAULT 'opus',
    `vadEnabled` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_audio_media_sessions_f29_tenantId_status_upda_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_audio_media_sessions_f29_tenantId_sessionKey_key`(`tenantId`, `sessionKey`),
    UNIQUE INDEX `bitlishortener_audio_media_sessions_f29_tenantId_idempotency_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_ocr_extraction_jobs_f30` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `jobKey` VARCHAR(191) NOT NULL,
    `engineTier` VARCHAR(191) NOT NULL DEFAULT 'tesseract',
    `pageCount` INTEGER NOT NULL DEFAULT 1,
    `jobState` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_ocr_extraction_jobs_f30_tenantId_status_updat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_ocr_extraction_jobs_f30_tenantId_jobKey_key`(`tenantId`, `jobKey`),
    UNIQUE INDEX `bitlishortener_ocr_extraction_jobs_f30_tenantId_idempotencyK_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
