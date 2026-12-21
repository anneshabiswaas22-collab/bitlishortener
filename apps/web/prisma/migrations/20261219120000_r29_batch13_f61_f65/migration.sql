-- R29 batch 13 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_partner_onboarding_f61` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `sequenceKey` VARCHAR(191) NOT NULL,
    `channel` VARCHAR(191) NOT NULL DEFAULT 'r25_email_drip',
    `stepCount` INTEGER NOT NULL DEFAULT 3,
    `gdprOptOutToken` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_partner_onboarding_f61_tenantId_status_update_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_partner_onboarding_f61_tenantId_sequenceKey_key`(`tenantId`, `sequenceKey`),
    UNIQUE INDEX `bitlishortener_partner_onboarding_f61_tenantId_idempotencyKe_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_link_rot_monitor_f62` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `monitorKey` VARCHAR(191) NOT NULL,
    `primaryUrl` VARCHAR(191) NOT NULL,
    `fallbackUrl` VARCHAR(191) NOT NULL,
    `lastHttpStatus` INTEGER NOT NULL DEFAULT 200,
    `rerouted` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(191) NOT NULL DEFAULT 'healthy',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_link_rot_monitor_f62_tenantId_status_updatedA_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_link_rot_monitor_f62_tenantId_monitorKey_key`(`tenantId`, `monitorKey`),
    UNIQUE INDEX `bitlishortener_link_rot_monitor_f62_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_utm_governance_f63` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `policyKey` VARCHAR(191) NOT NULL,
    `allowedSources` VARCHAR(191) NOT NULL,
    `lowercaseForce` BOOLEAN NOT NULL DEFAULT true,
    `cleanRatePct` DOUBLE NOT NULL DEFAULT 100,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_utm_governance_f63_tenantId_status_updatedAt_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_utm_governance_f63_tenantId_policyKey_key`(`tenantId`, `policyKey`),
    UNIQUE INDEX `bitlishortener_utm_governance_f63_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_partner_asset_kit_f64` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `kitKey` VARCHAR(191) NOT NULL,
    `kitVersion` VARCHAR(191) NOT NULL DEFAULT 'v1.0.0',
    `assetCount` INTEGER NOT NULL DEFAULT 0,
    `bundleSha256` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'published',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_partner_asset_kit_f64_tenantId_status_updated_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_partner_asset_kit_f64_tenantId_kitKey_key`(`tenantId`, `kitKey`),
    UNIQUE INDEX `bitlishortener_partner_asset_kit_f64_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_gated_links_f65` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `linkKey` VARCHAR(191) NOT NULL,
    `passwordHash` VARCHAR(191) NOT NULL,
    `clickCap` INTEGER NOT NULL DEFAULT 1000,
    `allowedCountries` VARCHAR(191) NOT NULL DEFAULT 'US,IN,GB',
    `expiresAtIso` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_gated_links_f65_tenantId_status_updatedAt_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_gated_links_f65_tenantId_linkKey_key`(`tenantId`, `linkKey`),
    UNIQUE INDEX `bitlishortener_gated_links_f65_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
