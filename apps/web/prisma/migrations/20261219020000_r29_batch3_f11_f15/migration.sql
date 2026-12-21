-- R29 batch 3 · MySQL schema baseline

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
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_telemetry_slo_windows_f11_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_telemetry_slo_windows_f11_tenant_id_updated_a_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_telemetry_slo_windows_f11_tenant_id_window_na_key`(`tenant_id`, `window_name`),
    PRIMARY KEY (`id`)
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
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_mcp_tool_invocations_f12_tenant_id_approval_s_idx`(`tenant_id`, `approval_state`),
    INDEX `bitlishortener_mcp_tool_invocations_f12_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_mcp_tool_invocations_f12_tenant_id_tool_name__key`(`tenant_id`, `tool_name`, `idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_cloudevents_outbox_f13` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `event_type` VARCHAR(191) NOT NULL,
    `target_workflow` VARCHAR(191) NOT NULL,
    `delivery_state` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `retry_count` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payload_json` JSON NOT NULL,
    `audit_checksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_cloudevents_outbox_f13_tenant_id_delivery_sta_idx`(`tenant_id`, `delivery_state`),
    INDEX `bitlishortener_cloudevents_outbox_f13_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_cloudevents_outbox_f13_tenant_id_target_workf_key`(`tenant_id`, `target_workflow`, `idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_search_sync_checkpoints_f14` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `index_name` VARCHAR(191) NOT NULL,
    `cursor_token` VARCHAR(191) NOT NULL,
    `indexed_docs` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payload_json` JSON NOT NULL,
    `audit_checksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_search_sync_checkpoints_f14_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_search_sync_checkpoints_f14_tenant_id_updated_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_search_sync_checkpoints_f14_tenant_id_index_n_key`(`tenant_id`, `index_name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_ci_quality_snapshots_f15` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `suite_name` VARCHAR(191) NOT NULL,
    `gate_verdict` VARCHAR(191) NOT NULL DEFAULT 'passed',
    `drift_count` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payload_json` JSON NOT NULL,
    `audit_checksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_ci_quality_snapshots_f15_tenant_id_gate_verdi_idx`(`tenant_id`, `gate_verdict`),
    INDEX `bitlishortener_ci_quality_snapshots_f15_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_ci_quality_snapshots_f15_tenant_id_suite_name_key`(`tenant_id`, `suite_name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
