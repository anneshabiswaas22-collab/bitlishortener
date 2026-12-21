-- R29 batch 10 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_click_fraud_shield_f46` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `ruleKey` VARCHAR(191) NOT NULL,
    `partnerId` VARCHAR(191) NOT NULL,
    `anomalyScore` INTEGER NOT NULL DEFAULT 0,
    `appealStatus` VARCHAR(191) NOT NULL DEFAULT 'active',
    `selfRefBlocked` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_click_fraud_shield_f46_tenantId_status_update_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_click_fraud_shield_f46_tenantId_ruleKey_key`(`tenantId`, `ruleKey`),
    UNIQUE INDEX `bitlishortener_click_fraud_shield_f46_tenantId_idempotencyKe_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_multi_touch_attribution_f47` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `modelKey` VARCHAR(191) NOT NULL,
    `attributionModel` VARCHAR(191) NOT NULL DEFAULT 'shapley',
    `halfLifeHours` INTEGER NOT NULL DEFAULT 168,
    `bayesianPrior` DOUBLE NOT NULL DEFAULT 0.1,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_multi_touch_attribution_f47_tenantId_status_u_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_multi_touch_attribution_f47_tenantId_modelKey_key`(`tenantId`, `modelKey`),
    UNIQUE INDEX `bitlishortener_multi_touch_attribution_f47_tenantId_idempote_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_partner_deal_reg_f48` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `dealKey` VARCHAR(191) NOT NULL,
    `partnerId` VARCHAR(191) NOT NULL,
    `prospectDomainHash` VARCHAR(191) NOT NULL,
    `dealValueCents` INTEGER NOT NULL,
    `dealStage` VARCHAR(191) NOT NULL DEFAULT 'registered',
    `ownerLockExpiresAt` DATETIME(3) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_partner_deal_reg_f48_tenantId_prospectDomainH_idx`(`tenantId`, `prospectDomainHash`, `ownerLockExpiresAt`),
    INDEX `bitlishortener_partner_deal_reg_f48_tenantId_status_updatedA_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_partner_deal_reg_f48_tenantId_dealKey_key`(`tenantId`, `dealKey`),
    UNIQUE INDEX `bitlishortener_partner_deal_reg_f48_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_vector_qr_studio_f49` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `qrKey` VARCHAR(191) NOT NULL,
    `destinationUrl` VARCHAR(191) NOT NULL,
    `fgHex` VARCHAR(191) NOT NULL DEFAULT '#000000',
    `bgHex` VARCHAR(191) NOT NULL DEFAULT '#FFFFFF',
    `contrastRatio` DOUBLE NOT NULL DEFAULT 21.0,
    `watermarkFree` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_vector_qr_studio_f49_tenantId_status_updatedA_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_vector_qr_studio_f49_tenantId_qrKey_key`(`tenantId`, `qrKey`),
    UNIQUE INDEX `bitlishortener_vector_qr_studio_f49_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_smart_routing_rules_f50` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `rulesetKey` VARCHAR(191) NOT NULL,
    `defaultUrl` VARCHAR(191) NOT NULL,
    `dagVerified` BOOLEAN NOT NULL DEFAULT true,
    `ipStorageMode` VARCHAR(191) NOT NULL DEFAULT 'none_gdpr',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_smart_routing_rules_f50_tenantId_status_updat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_smart_routing_rules_f50_tenantId_rulesetKey_key`(`tenantId`, `rulesetKey`),
    UNIQUE INDEX `bitlishortener_smart_routing_rules_f50_tenantId_idempotencyK_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
