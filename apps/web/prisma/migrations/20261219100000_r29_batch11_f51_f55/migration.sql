-- R29 batch 11 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_edge_ab_testing_f51` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `experimentKey` VARCHAR(191) NOT NULL,
    `controlUrl` VARCHAR(191) NOT NULL,
    `variantUrl` VARCHAR(191) NOT NULL,
    `trafficSplitBps` INTEGER NOT NULL DEFAULT 5000,
    `srmAlerted` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_edge_ab_testing_f51_tenantId_status_updatedAt_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_edge_ab_testing_f51_tenantId_experimentKey_key`(`tenantId`, `experimentKey`),
    UNIQUE INDEX `bitlishortener_edge_ab_testing_f51_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_revenue_webhooks_f52` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `eventKey` VARCHAR(191) NOT NULL,
    `processor` VARCHAR(191) NOT NULL DEFAULT 'stripe',
    `eventType` VARCHAR(191) NOT NULL DEFAULT 'charge.succeeded',
    `currency` VARCHAR(191) NOT NULL DEFAULT 'USD',
    `netAmountCents` INTEGER NOT NULL,
    `clawbackCents` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'processed',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_revenue_webhooks_f52_tenantId_status_updatedA_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_revenue_webhooks_f52_tenantId_eventKey_key`(`tenantId`, `eventKey`),
    UNIQUE INDEX `bitlishortener_revenue_webhooks_f52_tenantId_idempotencyKey_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_promo_code_attribution_f53` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `promoCode` VARCHAR(191) NOT NULL,
    `partnerId` VARCHAR(191) NOT NULL,
    `platform` VARCHAR(191) NOT NULL DEFAULT 'shopify',
    `velocityCapRpm` INTEGER NOT NULL DEFAULT 60,
    `leakAlerted` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_promo_code_attribution_f53_tenantId_status_up_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_promo_code_attribution_f53_tenantId_promoCode_key`(`tenantId`, `promoCode`),
    UNIQUE INDEX `bitlishortener_promo_code_attribution_f53_tenantId_idempoten_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_conversion_api_capi_f54` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `pipelineKey` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(191) NOT NULL DEFAULT 'meta_v20',
    `pixelId` VARCHAR(191) NOT NULL,
    `emqScore` DOUBLE NOT NULL DEFAULT 8.5,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_conversion_api_capi_f54_tenantId_status_updat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_conversion_api_capi_f54_tenantId_pipelineKey_key`(`tenantId`, `pipelineKey`),
    UNIQUE INDEX `bitlishortener_conversion_api_capi_f54_tenantId_idempotencyK_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_link_in_bio_microsites_f55` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `micrositeSlug` VARCHAR(191) NOT NULL,
    `cnameHost` VARCHAR(191) NOT NULL,
    `themeTokenId` VARCHAR(191) NOT NULL DEFAULT 'r05-minimal-light',
    `safetyVerified` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(191) NOT NULL DEFAULT 'published',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_link_in_bio_microsites_f55_tenantId_status_up_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_link_in_bio_microsites_f55_tenantId_microsite_key`(`tenantId`, `micrositeSlug`),
    UNIQUE INDEX `bitlishortener_link_in_bio_microsites_f55_tenantId_idempoten_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
