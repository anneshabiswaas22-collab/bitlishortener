-- R29 batch 2 · MySQL schema baseline

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f06_state_f06` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `rule_name` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payload_json` JSON NOT NULL,
    `audit_checksum` VARCHAR(191) NOT NULL,
    `last_latency_ms` INTEGER NOT NULL DEFAULT 0,
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_core_f06_state_f06_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_core_f06_state_f06_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_core_f06_state_f06_tenant_id_rule_name_key`(`tenant_id`, `rule_name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f07_state_f07` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `policy_name` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payload_json` JSON NOT NULL,
    `audit_checksum` VARCHAR(191) NOT NULL,
    `blocked_count` INTEGER NOT NULL DEFAULT 0,
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_core_f07_state_f07_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_core_f07_state_f07_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_core_f07_state_f07_tenant_id_policy_name_key`(`tenant_id`, `policy_name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f08_state_f08` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `connector_name` VARCHAR(191) NOT NULL,
    `target_system` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payload_json` JSON NOT NULL,
    `audit_checksum` VARCHAR(191) NOT NULL,
    `synced_events` INTEGER NOT NULL DEFAULT 0,
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_core_f08_state_f08_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_core_f08_state_f08_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_core_f08_state_f08_tenant_id_connector_name_key`(`tenant_id`, `connector_name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_reliability_incidents_f09` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `namespace` VARCHAR(128) NOT NULL,
    `object_id` VARCHAR(191) NOT NULL,
    `relation` VARCHAR(32) NOT NULL,
    `subject_id` VARCHAR(191) NOT NULL,
    `decision` VARCHAR(191) NOT NULL DEFAULT 'allow',
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payload_json` JSON NOT NULL,
    `audit_checksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_reliability_incidents_f09_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_reliability_incidents_f09_tenant_id_updated_a_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_reliability_incidents_f09_tenant_id_namespace_key`(`tenant_id`, `namespace`, `object_id`, `relation`, `subject_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_ai_routing_traces_f10` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `route_name` VARCHAR(191) NOT NULL,
    `selected_model` VARCHAR(191) NOT NULL,
    `dlp_verdict` VARCHAR(191) NOT NULL,
    `estimated_cost_usd` DOUBLE NOT NULL DEFAULT 0.0,
    `latency_budget_ms` INTEGER NOT NULL DEFAULT 250,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `payload_json` JSON NOT NULL,
    `audit_checksum` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_ai_routing_traces_f10_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_ai_routing_traces_f10_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_ai_routing_traces_f10_tenant_id_route_name_key`(`tenant_id`, `route_name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
