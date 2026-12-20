-- Idempotent MySQL DDL for R29 Batch 5 (R29-F21..R29-F25)

CREATE TABLE IF NOT EXISTS `bitlishortener_edge_cache_policies_f21` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `policyKey` VARCHAR(191) NOT NULL,
  `routePattern` VARCHAR(256) NOT NULL,
  `ttlSeconds` INT NOT NULL DEFAULT 60,
  `staleWhileRevalidate` INT NOT NULL DEFAULT 300,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(128) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f21_tenant_policy_key` (`tenantId`, `policyKey`),
  UNIQUE INDEX `f21_tenant_idem_key` (`tenantId`, `idempotencyKey`),
  INDEX `f21_tenant_status_updated_idx` (`tenantId`, `status`, `updatedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_crdt_docs_f22` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `docSlug` VARCHAR(191) NOT NULL,
  `lamportClock` INT NOT NULL DEFAULT 1,
  `activePeers` INT NOT NULL DEFAULT 1,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(128) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f22_tenant_doc_slug_key` (`tenantId`, `docSlug`),
  UNIQUE INDEX `f22_tenant_idem_key` (`tenantId`, `idempotencyKey`),
  INDEX `f22_tenant_status_updated_idx` (`tenantId`, `status`, `updatedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_bi_dashboards_f23` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `dashboardSlug` VARCHAR(191) NOT NULL,
  `embedMode` VARCHAR(64) NOT NULL DEFAULT 'signed_jwt',
  `refreshSeconds` INT NOT NULL DEFAULT 300,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(128) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f23_tenant_dashboard_slug_key` (`tenantId`, `dashboardSlug`),
  UNIQUE INDEX `f23_tenant_idem_key` (`tenantId`, `idempotencyKey`),
  INDEX `f23_tenant_status_updated_idx` (`tenantId`, `status`, `updatedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_pdf_exports_f24` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `reportSlug` VARCHAR(191) NOT NULL,
  `templateName` VARCHAR(128) NOT NULL DEFAULT 'executive_summary',
  `renderState` VARCHAR(64) NOT NULL DEFAULT 'queued',
  `contentSha256` VARCHAR(128) NOT NULL,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(128) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f24_tenant_idem_key` (`tenantId`, `idempotencyKey`),
  INDEX `f24_tenant_render_updated_idx` (`tenantId`, `renderState`, `updatedAt`),
  INDEX `f24_tenant_status_updated_idx` (`tenantId`, `status`, `updatedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_feature_flags_f25` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NULL,
  `flagKey` VARCHAR(191) NOT NULL,
  `rolloutPct` INT NOT NULL DEFAULT 0,
  `killSwitch` BOOLEAN NOT NULL DEFAULT false,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payloadJson` JSON NOT NULL,
  `auditChecksum` VARCHAR(128) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(191) NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f25_tenant_flag_key` (`tenantId`, `flagKey`),
  UNIQUE INDEX `f25_tenant_idem_key` (`tenantId`, `idempotencyKey`),
  INDEX `f25_tenant_status_updated_idx` (`tenantId`, `status`, `updatedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
