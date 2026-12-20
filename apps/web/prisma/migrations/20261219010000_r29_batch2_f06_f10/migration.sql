-- Batch 2 Migration (Part of #19: R29-F06 through R29-F10)
-- Idempotent DDL with composite tenant_id indexes and optimistic locking version columns

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f06_state_f06` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `rule_name` VARCHAR(191) NOT NULL,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `last_latency_ms` INTEGER NOT NULL DEFAULT 0,
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f06_tenant_rule_uq` (`tenant_id`, `rule_name`),
  INDEX `f06_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `f06_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f07_state_f07` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `policy_name` VARCHAR(191) NOT NULL,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `blocked_count` INTEGER NOT NULL DEFAULT 0,
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f07_tenant_policy_uq` (`tenant_id`, `policy_name`),
  INDEX `f07_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `f07_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f08_state_f08` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `connector_name` VARCHAR(191) NOT NULL,
  `target_system` VARCHAR(64) NOT NULL,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `synced_events` INTEGER NOT NULL DEFAULT 0,
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f08_tenant_connector_uq` (`tenant_id`, `connector_name`),
  INDEX `f08_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `f08_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_reliability_incidents_f09` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `namespace` VARCHAR(128) NOT NULL,
  `object_id` VARCHAR(128) NOT NULL,
  `relation` VARCHAR(64) NOT NULL,
  `subject_id` VARCHAR(128) NOT NULL,
  `decision` VARCHAR(32) NOT NULL DEFAULT 'allow',
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f09_tenant_tuple_uq` (`tenant_id`, `namespace`, `object_id`, `relation`, `subject_id`),
  INDEX `f09_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `f09_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_ai_routing_traces_f10` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `route_name` VARCHAR(191) NOT NULL,
  `selected_model` VARCHAR(128) NOT NULL,
  `dlp_verdict` VARCHAR(32) NOT NULL,
  `estimated_cost_usd` DOUBLE NOT NULL DEFAULT 0.0,
  `latency_budget_ms` INTEGER NOT NULL DEFAULT 250,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f10_tenant_route_uq` (`tenant_id`, `route_name`),
  INDEX `f10_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `f10_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
