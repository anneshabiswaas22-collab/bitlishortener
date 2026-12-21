-- R29 batch 14 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_portfolio_import_f66` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `importJobKey` VARCHAR(191) NOT NULL,
    `sourcePlatform` VARCHAR(191) NOT NULL DEFAULT 'bitly',
    `totalLinks` INTEGER NOT NULL DEFAULT 0,
    `conflictCount` INTEGER NOT NULL DEFAULT 0,
    `manifestSha256` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'staged',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_portfolio_import_f66_tenantId_status_updatedA_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_portfolio_import_f66_tenantId_importJobKey_key`(`tenantId`, `importJobKey`),
    UNIQUE INDEX `bitlishortener_portfolio_import_f66_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_affiliate_marketplace_f67` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `programKey` VARCHAR(191) NOT NULL,
    `nicheTag` VARCHAR(191) NOT NULL DEFAULT 'saas',
    `verifiedGmvCents` INTEGER NOT NULL DEFAULT 0,
    `minPayoutRating` DOUBLE NOT NULL DEFAULT 4.5,
    `optInEnabled` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(191) NOT NULL DEFAULT 'listed',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_affiliate_marketplace_f67_tenantId_status_upd_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_affiliate_marketplace_f67_tenantId_programKey_key`(`tenantId`, `programKey`),
    UNIQUE INDEX `bitlishortener_affiliate_marketplace_f67_tenantId_idempotenc_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_agency_workspaces_f68` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `agencyKey` VARCHAR(191) NOT NULL,
    `clientCount` INTEGER NOT NULL DEFAULT 0,
    `billingTier` VARCHAR(191) NOT NULL DEFAULT 'agency_199',
    `monthlyCents` INTEGER NOT NULL DEFAULT 19900,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_agency_workspaces_f68_tenantId_status_updated_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_agency_workspaces_f68_tenantId_agencyKey_key`(`tenantId`, `agencyKey`),
    UNIQUE INDEX `bitlishortener_agency_workspaces_f68_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_og_preview_cards_f69` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `cardKey` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `ogVersion` INTEGER NOT NULL DEFAULT 1,
    `cdnUrl` VARCHAR(191) NOT NULL,
    `digestSha256` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'published',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_og_preview_cards_f69_tenantId_status_updatedA_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_og_preview_cards_f69_tenantId_cardKey_key`(`tenantId`, `cardKey`),
    UNIQUE INDEX `bitlishortener_og_preview_cards_f69_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_mcp_server_ops_f70` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `toolPolicyKey` VARCHAR(191) NOT NULL,
    `allowedScopes` VARCHAR(191) NOT NULL,
    `maxCallsPerMin` INTEGER NOT NULL DEFAULT 60,
    `attestationSig` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_mcp_server_ops_f70_tenantId_status_updatedAt_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_mcp_server_ops_f70_tenantId_toolPolicyKey_key`(`tenantId`, `toolPolicyKey`),
    UNIQUE INDEX `bitlishortener_mcp_server_ops_f70_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
