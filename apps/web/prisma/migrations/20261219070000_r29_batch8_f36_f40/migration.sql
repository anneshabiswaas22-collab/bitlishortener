-- Idempotent migration for R29 Batch 8 (R29-F36..R29-F40)

CREATE TABLE IF NOT EXISTS `bitlishortener_regional_shard_directory_f36` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `shardKey` VARCHAR(191) NOT NULL,
  `homeRegion` VARCHAR(191) NOT NULL,
  `replicationMode` VARCHAR(191) NOT NULL DEFAULT 'active-active',
  `ttfbBudgetMs` INT NOT NULL DEFAULT 80,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_region_f36_tenant_shard_key`(`tenantId`, `shardKey`),
  UNIQUE INDEX `bitlishortener_region_f36_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_region_f36_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_ecosystem_federation_links_f37` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `federationKey` VARCHAR(191) NOT NULL,
  `partnerOrgId` VARCHAR(191) NOT NULL,
  `handshakeState` VARCHAR(191) NOT NULL DEFAULT 'proposed',
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_fed_f37_tenant_fed_key`(`tenantId`, `federationKey`),
  UNIQUE INDEX `bitlishortener_fed_f37_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_fed_f37_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_web_workspace_sessions_f38` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `sessionKey` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `shellVersion` VARCHAR(191) NOT NULL DEFAULT '1.0.0',
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_web_f38_tenant_sess_key`(`tenantId`, `sessionKey`),
  UNIQUE INDEX `bitlishortener_web_f38_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_web_f38_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_desktop_sync_state_f39` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `deviceId` VARCHAR(191) NOT NULL,
  `lastSeq` INT NOT NULL DEFAULT 0,
  `airGappedMode` BOOLEAN NOT NULL DEFAULT false,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_desk_f39_tenant_dev_key`(`tenantId`, `deviceId`),
  UNIQUE INDEX `bitlishortener_desk_f39_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_desk_f39_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_platform_integration_bindings_f40` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `bindingKey` VARCHAR(191) NOT NULL,
  `platformId` VARCHAR(191) NOT NULL,
  `bindingStatus` VARCHAR(191) NOT NULL DEFAULT 'standalone',
  `zedToken` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_plat_f40_tenant_bind_key`(`tenantId`, `bindingKey`),
  UNIQUE INDEX `bitlishortener_plat_f40_tenant_idemp_key`(`tenantId`, `idempotencyKey`),
  INDEX `bitlishortener_plat_f40_tenant_status_idx`(`tenantId`, `status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
