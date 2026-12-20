-- Batch 3 (Part of #19): R29-F11 through R29-F15 idempotent MySQL DDL

CREATE TABLE IF NOT EXISTS `bitlishortener_telemetry_slo_windows_f11` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `window_name` VARCHAR(191) NOT NULL,
  `service_name` VARCHAR(191) NOT NULL,
  `sample_rate` DOUBLE NOT NULL DEFAULT 0.1,
  `error_budget_pct` DOUBLE NOT NULL DEFAULT 99.9,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_telemetry_slo_windows_f11_tenant_window_key` (`tenant_id`, `window_name`),
  INDEX `bitlishortener_telemetry_slo_windows_f11_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `bitlishortener_telemetry_slo_windows_f11_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_mcp_tool_invocations_f12` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `tool_name` VARCHAR(191) NOT NULL,
  `approval_state` VARCHAR(191) NOT NULL DEFAULT 'pending_approval',
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_mcp_tool_invocations_f12_tenant_tool_idem_key` (`tenant_id`, `tool_name`, `idempotency_key`),
  INDEX `bitlishortener_mcp_tool_invocations_f12_tenant_approval_idx` (`tenant_id`, `approval_state`),
  INDEX `bitlishortener_mcp_tool_invocations_f12_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_cloudevents_outbox_f13` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `event_type` VARCHAR(191) NOT NULL,
  `target_workflow` VARCHAR(191) NOT NULL,
  `delivery_state` VARCHAR(191) NOT NULL DEFAULT 'pending',
  `retry_count` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_cloudevents_outbox_f13_tenant_workflow_idem_key` (`tenant_id`, `target_workflow`, `idempotency_key`),
  INDEX `bitlishortener_cloudevents_outbox_f13_tenant_delivery_idx` (`tenant_id`, `delivery_state`),
  INDEX `bitlishortener_cloudevents_outbox_f13_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_search_sync_checkpoints_f14` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `index_name` VARCHAR(191) NOT NULL,
  `cursor_token` VARCHAR(191) NOT NULL,
  `indexed_docs` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_search_sync_checkpoints_f14_tenant_index_key` (`tenant_id`, `index_name`),
  INDEX `bitlishortener_search_sync_checkpoints_f14_tenant_status_idx` (`tenant_id`, `status`),
  INDEX `bitlishortener_search_sync_checkpoints_f14_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_ci_quality_snapshots_f15` (
  `id` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `suite_name` VARCHAR(191) NOT NULL,
  `gate_verdict` VARCHAR(191) NOT NULL DEFAULT 'passed',
  `drift_count` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(191) NOT NULL DEFAULT 'active',
  `payload_json` JSON NOT NULL,
  `audit_checksum` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bitlishortener_ci_quality_snapshots_f15_tenant_suite_key` (`tenant_id`, `suite_name`),
  INDEX `bitlishortener_ci_quality_snapshots_f15_tenant_verdict_idx` (`tenant_id`, `gate_verdict`),
  INDEX `bitlishortener_ci_quality_snapshots_f15_tenant_updated_idx` (`tenant_id`, `updated_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
