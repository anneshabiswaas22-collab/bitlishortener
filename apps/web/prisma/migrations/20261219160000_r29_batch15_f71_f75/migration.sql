-- R29 batch 15 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_sms_carrier_shortening_f71` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `domainKey` VARCHAR(191) NOT NULL,
    `carrierDomain` VARCHAR(191) NOT NULL,
    `dltTemplateId` VARCHAR(191) NULL,
    `tenDlcCampaignId` VARCHAR(191) NULL,
    `deliveryRatePct` DOUBLE NOT NULL DEFAULT 99.5,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_sms_carrier_shortening_f71_tenantId_status_up_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_sms_carrier_shortening_f71_tenantId_domainKey_key`(`tenantId`, `domainKey`),
    UNIQUE INDEX `bitlishortener_sms_carrier_shortening_f71_tenantId_idempoten_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_partner_leaderboard_f72` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `boardKey` VARCHAR(191) NOT NULL,
    `period` VARCHAR(191) NOT NULL DEFAULT 'monthly',
    `bountyPoolCents` INTEGER NOT NULL DEFAULT 0,
    `verifiedSalesOnly` BOOLEAN NOT NULL DEFAULT true,
    `anonymizeAliases` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_partner_leaderboard_f72_tenantId_status_updat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_partner_leaderboard_f72_tenantId_boardKey_key`(`tenantId`, `boardKey`),
    UNIQUE INDEX `bitlishortener_partner_leaderboard_f72_tenantId_idempotencyK_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_sovereign_pack_f73` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `releaseKey` VARCHAR(191) NOT NULL,
    `helmChartVersion` VARCHAR(191) NOT NULL DEFAULT '1.0.0',
    `complianceProfile` VARCHAR(191) NOT NULL DEFAULT 'gdpr_dpdp',
    `manifestSha256` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'published',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_sovereign_pack_f73_tenantId_status_updatedAt_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_sovereign_pack_f73_tenantId_releaseKey_key`(`tenantId`, `releaseKey`),
    UNIQUE INDEX `bitlishortener_sovereign_pack_f73_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_sub_affiliate_network_f74` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `networkKey` VARCHAR(191) NOT NULL,
    `parentPartnerId` VARCHAR(191) NOT NULL,
    `childPartnerId` VARCHAR(191) NOT NULL,
    `parentSplitBps` INTEGER NOT NULL DEFAULT 1000,
    `childSplitBps` INTEGER NOT NULL DEFAULT 2000,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_sub_affiliate_network_f74_tenantId_childPartn_idx`(`tenantId`, `childPartnerId`, `parentPartnerId`),
    INDEX `bitlishortener_sub_affiliate_network_f74_tenantId_status_upd_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_sub_affiliate_network_f74_tenantId_networkKey_key`(`tenantId`, `networkKey`),
    UNIQUE INDEX `bitlishortener_sub_affiliate_network_f74_tenantId_idempotenc_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_dark_social_attribution_f75` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `signalKey` VARCHAR(191) NOT NULL,
    `channelSource` VARCHAR(191) NOT NULL DEFAULT 'slack',
    `attributedCents` INTEGER NOT NULL DEFAULT 0,
    `confidenceScore` DOUBLE NOT NULL DEFAULT 0.85,
    `status` VARCHAR(191) NOT NULL DEFAULT 'recorded',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_dark_social_attribution_f75_tenantId_status_u_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_dark_social_attribution_f75_tenantId_signalKe_key`(`tenantId`, `signalKey`),
    UNIQUE INDEX `bitlishortener_dark_social_attribution_f75_tenantId_idempote_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
