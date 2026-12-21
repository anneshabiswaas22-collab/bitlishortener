-- R29 batch 12 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_phishing_brand_guard_f56` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `scanKey` VARCHAR(191) NOT NULL,
    `targetUrl` VARCHAR(191) NOT NULL,
    `riskScore` INTEGER NOT NULL DEFAULT 0,
    `verdict` VARCHAR(191) NOT NULL DEFAULT 'allow',
    `allowlisted` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_phishing_brand_guard_f56_tenantId_status_upda_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_phishing_brand_guard_f56_tenantId_scanKey_key`(`tenantId`, `scanKey`),
    UNIQUE INDEX `bitlishortener_phishing_brand_guard_f56_tenantId_idempotency_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_commission_rules_f57` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `ruleKey` VARCHAR(191) NOT NULL,
    `ruleType` VARCHAR(191) NOT NULL DEFAULT 'tiered_recurring',
    `baseRateBps` INTEGER NOT NULL DEFAULT 2000,
    `recurringMonths` INTEGER NOT NULL DEFAULT 12,
    `snapshotHash` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_commission_rules_f57_tenantId_status_updatedA_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_commission_rules_f57_tenantId_ruleKey_key`(`tenantId`, `ruleKey`),
    UNIQUE INDEX `bitlishortener_commission_rules_f57_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_whitelabel_portal_f58` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `customDomain` VARCHAR(191) NOT NULL,
    `sslCaPrimary` VARCHAR(191) NOT NULL DEFAULT 'letsencrypt',
    `sslCaFallback` VARCHAR(191) NOT NULL DEFAULT 'zerossl',
    `zeroBranding` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_whitelabel_portal_f58_tenantId_status_updated_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_whitelabel_portal_f58_tenantId_customDomain_key`(`tenantId`, `customDomain`),
    UNIQUE INDEX `bitlishortener_whitelabel_portal_f58_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_bulk_link_qr_factory_f59` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `batchKey` VARCHAR(191) NOT NULL,
    `rowCount` INTEGER NOT NULL,
    `lazyHydration` BOOLEAN NOT NULL DEFAULT false,
    `signedExportSig` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_bulk_link_qr_factory_f59_tenantId_status_upda_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_bulk_link_qr_factory_f59_tenantId_batchKey_key`(`tenantId`, `batchKey`),
    UNIQUE INDEX `bitlishortener_bulk_link_qr_factory_f59_tenantId_idempotency_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_bi_attribution_sync_f60` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `syncKey` VARCHAR(191) NOT NULL,
    `destination` VARCHAR(191) NOT NULL DEFAULT 'posthog_r07_and_sql_r37',
    `dedupedEvents` INTEGER NOT NULL DEFAULT 0,
    `ltvCacRatio` DOUBLE NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'synced',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_bi_attribution_sync_f60_tenantId_status_updat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_bi_attribution_sync_f60_tenantId_syncKey_key`(`tenantId`, `syncKey`),
    UNIQUE INDEX `bitlishortener_bi_attribution_sync_f60_tenantId_idempotencyK_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
