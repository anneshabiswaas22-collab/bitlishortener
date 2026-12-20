-- Idempotent migration for R29 Batch 7 (R29-F31..R29-F35)

CREATE TABLE IF NOT EXISTS `bitlishortener_deployment_release_meta_f31` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `releaseKey` VARCHAR(191) NOT NULL,
  `chartVersion` VARCHAR(191) NOT NULL,
  `airGapped` BOOLEAN NOT NULL DEFAULT true,
  `reconcileState` VARCHAR(191) NOT NULL DEFAULT 'staged',
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_deploy_f31_tenant_release_key`(`tenantId`, `releaseKey`),
  UNIQUE INDEX `bitlishortener_deploy_f31_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_deploy_f31_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_installed_extensions_f32` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `pluginKey` VARCHAR(191) NOT NULL,
  `hookEvent` VARCHAR(191) NOT NULL,
  `sandboxTier` VARCHAR(191) NOT NULL DEFAULT 'isolate',
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_plugins_f32_tenant_plugin_key`(`tenantId`, `pluginKey`),
  UNIQUE INDEX `bitlishortener_plugins_f32_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_plugins_f32_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_i18n_override_bundles_f33` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `bundleKey` VARCHAR(191) NOT NULL,
  `locale` VARCHAR(191) NOT NULL DEFAULT 'en-US',
  `direction` VARCHAR(191) NOT NULL DEFAULT 'ltr',
  `regionCode` VARCHAR(191) NOT NULL DEFAULT 'US',
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_i18n_f33_tenant_bundle_key`(`tenantId`, `bundleKey`),
  UNIQUE INDEX `bitlishortener_i18n_f33_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_i18n_f33_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_mobile_sync_cursors_f34` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `deviceKey` VARCHAR(191) NOT NULL,
  `cursorSeq` INT NOT NULL DEFAULT 0,
  `pushEnabled` BOOLEAN NOT NULL DEFAULT true,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_pwa_f34_tenant_device_key`(`tenantId`, `deviceKey`),
  UNIQUE INDEX `bitlishortener_pwa_f34_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_pwa_f34_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_autonomous_agent_runs_f35` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `runKey` VARCHAR(191) NOT NULL,
  `domainScope` VARCHAR(191) NOT NULL,
  `runState` VARCHAR(191) NOT NULL DEFAULT 'planned',
  `maxSteps` INT NOT NULL DEFAULT 8,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_agent_f35_tenant_run_key`(`tenantId`, `runKey`),
  UNIQUE INDEX `bitlishortener_agent_f35_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_agent_f35_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
