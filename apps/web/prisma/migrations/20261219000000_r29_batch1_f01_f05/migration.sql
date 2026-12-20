-- Batch 1 Migration (Part of #19: R29-F01 through R29-F05)
-- Idempotent DDL with composite tenant_id indexes and optimistic locking version columns

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f01_state_f01` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `edge_slug` VARCHAR(191) NOT NULL,
  `destination_url` TEXT NOT NULL,
  `dag_nodes_json` JSON NOT NULL,
  `dag_edges_json` JSON NOT NULL,
  `compiled_ast_hash` VARCHAR(191) NOT NULL,
  `checkpoint_digest` VARCHAR(191) NOT NULL,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `last_latency_ms` INTEGER NOT NULL DEFAULT 0,
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f01_tenant_slug_uq` (`tenant_id`, `edge_slug`),
  INDEX `f01_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `f01_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f02_state_f02` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `pipeline_name` VARCHAR(191) NOT NULL,
  `attribution_model` VARCHAR(64) NOT NULL,
  `window_days` INTEGER NOT NULL DEFAULT 30,
  `max_concurrency` INTEGER NOT NULL DEFAULT 16,
  `backpressure_threshold` INTEGER NOT NULL DEFAULT 1000,
  `total_revenue_cents` INTEGER NOT NULL DEFAULT 0,
  `total_conversions` INTEGER NOT NULL DEFAULT 0,
  `checksum_sha256` VARCHAR(191) NOT NULL,
  `touchpoints_json` JSON NOT NULL,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f02_tenant_pipeline_uq` (`tenant_id`, `pipeline_name`),
  INDEX `f02_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `f02_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f03_state_f03` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `hostname` VARCHAR(191) NOT NULL,
  `cert_status` VARCHAR(64) NOT NULL DEFAULT 'pending_dns',
  `issuer` VARCHAR(64) NOT NULL DEFAULT 'letsencrypt',
  `lamport_clock` INTEGER NOT NULL DEFAULT 1,
  `vector_clock_json` JSON NOT NULL,
  `snapshot_digest` VARCHAR(191) NOT NULL,
  `encrypted_key_cipher` TEXT NULL,
  `encrypted_key_iv` VARCHAR(191) NULL,
  `encrypted_key_tag` VARCHAR(191) NULL,
  `expires_at` DATETIME(3) NULL,
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f03_tenant_hostname_uq` (`tenant_id`, `hostname`),
  INDEX `f03_tenant_status_idx` (`tenant_id`, `cert_status`),
  INDEX `f03_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f04_state_f04` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `label` VARCHAR(191) NOT NULL,
  `short_url` TEXT NOT NULL,
  `ios_universal_link` TEXT NULL,
  `android_app_link` TEXT NULL,
  `fallback_url` TEXT NOT NULL,
  `qr_config_json` JSON NOT NULL,
  `confidence_score` DOUBLE NOT NULL DEFAULT 0.0,
  `grounding_spans_json` JSON NOT NULL,
  `webhook_url` TEXT NULL,
  `webhook_signature` VARCHAR(191) NULL,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f04_tenant_label_uq` (`tenant_id`, `label`),
  INDEX `f04_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `f04_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f05_state_f05` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `program_name` VARCHAR(191) NOT NULL,
  `partner_id` VARCHAR(191) NOT NULL,
  `commission_bps` INTEGER NOT NULL,
  `currency` VARCHAR(16) NOT NULL DEFAULT 'USD',
  `rule_dag_nodes_json` JSON NOT NULL,
  `rule_dag_edges_json` JSON NOT NULL,
  `rule_digest_sha256` VARCHAR(191) NOT NULL,
  `total_accrued_cents` INTEGER NOT NULL DEFAULT 0,
  `last_ledger_hash` VARCHAR(191) NOT NULL,
  `status` VARCHAR(64) NOT NULL DEFAULT 'active',
  `version` INTEGER NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `f05_tenant_program_partner_uq` (`tenant_id`, `program_name`, `partner_id`),
  INDEX `f05_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `f05_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_r29_idempotency_keys` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `route_key` VARCHAR(191) NOT NULL,
  `idemp_key` VARCHAR(191) NOT NULL,
  `request_hash` VARCHAR(191) NOT NULL,
  `response_code` INTEGER NOT NULL,
  `response_json` JSON NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `r29_idemp_tenant_route_key_uq` (`tenant_id`, `route_key`, `idemp_key`),
  INDEX `r29_idemp_tenant_created_idx` (`tenant_id`, `created_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_r29_audit_ledger` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `feature_code` VARCHAR(32) NOT NULL,
  `entity_id` VARCHAR(191) NOT NULL,
  `actor_id` VARCHAR(191) NOT NULL,
  `action` VARCHAR(64) NOT NULL,
  `amount_cents` INTEGER NOT NULL DEFAULT 0,
  `payload_json` JSON NOT NULL,
  `prev_hash` VARCHAR(191) NOT NULL,
  `entry_hash` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `r29_ledger_tenant_feature_idx` (`tenant_id`, `feature_code`, `created_at`),
  INDEX `r29_ledger_tenant_entity_idx` (`tenant_id`, `entity_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
