-- R29 batch 9 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_anycast_edge_cache_f41` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `routeKey` VARCHAR(191) NOT NULL,
    `originUrl` VARCHAR(191) NOT NULL,
    `popRegion` VARCHAR(191) NOT NULL DEFAULT 'global-anycast',
    `rttBudgetMs` INTEGER NOT NULL DEFAULT 12,
    `swrTtlSeconds` INTEGER NOT NULL DEFAULT 60,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_anycast_edge_cache_f41_tenantId_status_update_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_anycast_edge_cache_f41_tenantId_routeKey_key`(`tenantId`, `routeKey`),
    UNIQUE INDEX `bitlishortener_anycast_edge_cache_f41_tenantId_idempotencyKe_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_first_party_attribution_sdk_f42` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `sdkKey` VARCHAR(191) NOT NULL,
    `cnameHost` VARCHAR(191) NOT NULL,
    `consentMode` VARCHAR(191) NOT NULL DEFAULT 'gdpr_strict',
    `probabilisticFallback` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_first_party_attribution_sdk_f42_tenantId_stat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_first_party_attribution_sdk_f42_tenantId_sdkK_key`(`tenantId`, `sdkKey`),
    UNIQUE INDEX `bitlishortener_first_party_attribution_sdk_f42_tenantId_idem_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_zero_gmv_partner_portal_f43` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `partnerSlug` VARCHAR(191) NOT NULL,
    `portalDomain` VARCHAR(191) NOT NULL,
    `kycStatus` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `fairUseTier` VARCHAR(191) NOT NULL DEFAULT 'growth_100k',
    `gmvTaxBps` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_zero_gmv_partner_portal_f43_tenantId_status_u_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_zero_gmv_partner_portal_f43_tenantId_partnerS_key`(`tenantId`, `partnerSlug`),
    UNIQUE INDEX `bitlishortener_zero_gmv_partner_portal_f43_tenantId_idempote_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_automated_payouts_tax_f44` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `payoutKey` VARCHAR(191) NOT NULL,
    `partnerId` VARCHAR(191) NOT NULL,
    `taxFormType` VARCHAR(191) NOT NULL DEFAULT 'W-9',
    `payoutRail` VARCHAR(191) NOT NULL DEFAULT 'stripe_connect',
    `currency` VARCHAR(191) NOT NULL DEFAULT 'USD',
    `amountCents` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'scheduled',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_automated_payouts_tax_f44_tenantId_status_upd_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_automated_payouts_tax_f44_tenantId_payoutKey_key`(`tenantId`, `payoutKey`),
    UNIQUE INDEX `bitlishortener_automated_payouts_tax_f44_tenantId_idempotenc_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_deferred_deep_links_f45` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `appKey` VARCHAR(191) NOT NULL,
    `iosBundleId` VARCHAR(191) NOT NULL,
    `androidPackage` VARCHAR(191) NOT NULL,
    `skadNetworkId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_deferred_deep_links_f45_tenantId_status_updat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_deferred_deep_links_f45_tenantId_appKey_key`(`tenantId`, `appKey`),
    UNIQUE INDEX `bitlishortener_deferred_deep_links_f45_tenantId_idempotencyK_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
