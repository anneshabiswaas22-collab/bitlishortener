-- R29 batch 16 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_partner_churn_scorer_f76` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `partnerScoreKey` VARCHAR(191) NOT NULL,
    `partnerId` VARCHAR(191) NOT NULL,
    `churnRiskScore` DOUBLE NOT NULL DEFAULT 0.1,
    `potentialScore` DOUBLE NOT NULL DEFAULT 0.5,
    `riskBand` VARCHAR(191) NOT NULL DEFAULT 'low',
    `status` VARCHAR(191) NOT NULL DEFAULT 'scored',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_partner_churn_scorer_f76_tenantId_status_upda_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_partner_churn_scorer_f76_tenantId_partnerScor_key`(`tenantId`, `partnerScoreKey`),
    UNIQUE INDEX `bitlishortener_partner_churn_scorer_f76_tenantId_idempotency_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_metered_attribution_api_f77` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `meterKey` VARCHAR(191) NOT NULL,
    `planTier` VARCHAR(191) NOT NULL DEFAULT 'pro',
    `includedUnits` INTEGER NOT NULL DEFAULT 100000,
    `consumedUnits` INTEGER NOT NULL DEFAULT 0,
    `overageCents` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_metered_attribution_api_f77_tenantId_status_u_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_metered_attribution_api_f77_tenantId_meterKey_key`(`tenantId`, `meterKey`),
    UNIQUE INDEX `bitlishortener_metered_attribution_api_f77_tenantId_idempote_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_commission_reconcile_f78` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `reconcileKey` VARCHAR(191) NOT NULL,
    `periodKey` VARCHAR(191) NOT NULL,
    `expectedTotalCents` INTEGER NOT NULL DEFAULT 0,
    `settledTotalCents` INTEGER NOT NULL DEFAULT 0,
    `discrepancyCents` INTEGER NOT NULL DEFAULT 0,
    `ledgerChainHash` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'reconciled',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_commission_reconcile_f78_tenantId_status_upda_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_commission_reconcile_f78_tenantId_reconcileKe_key`(`tenantId`, `reconcileKey`),
    UNIQUE INDEX `bitlishortener_commission_reconcile_f78_tenantId_idempotency_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_open_weight_ml_eval_f79` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `evalRunKey` VARCHAR(191) NOT NULL,
    `taskDomain` VARCHAR(191) NOT NULL DEFAULT 'malicious_link_guard',
    `modelId` VARCHAR(191) NOT NULL,
    `f1Score` DOUBLE NOT NULL DEFAULT 0.92,
    `p95LatencyMs` INTEGER NOT NULL DEFAULT 45,
    `artifactSha256` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'approved',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_open_weight_ml_eval_f79_tenantId_status_updat_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_open_weight_ml_eval_f79_tenantId_evalRunKey_key`(`tenantId`, `evalRunKey`),
    UNIQUE INDEX `bitlishortener_open_weight_ml_eval_f79_tenantId_idempotencyK_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_autonomous_nl_exec_f80` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `executionKey` VARCHAR(191) NOT NULL,
    `intentCategory` VARCHAR(191) NOT NULL DEFAULT 'link_ops',
    `requiresApproval` BOOLEAN NOT NULL DEFAULT false,
    `planDigestSha256` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'planned',
    `payloadJson` JSON NOT NULL,
    `auditChecksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(191) NOT NULL,
    `updatedBy` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_autonomous_nl_exec_f80_tenantId_status_update_idx`(`tenantId`, `status`, `updatedAt`),
    UNIQUE INDEX `bitlishortener_autonomous_nl_exec_f80_tenantId_executionKey_key`(`tenantId`, `executionKey`),
    UNIQUE INDEX `bitlishortener_autonomous_nl_exec_f80_tenantId_idempotencyKe_key`(`tenantId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
