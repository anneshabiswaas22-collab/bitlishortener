-- R29 batch 1 · MySQL schema baseline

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
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `last_latency_ms` INTEGER NOT NULL DEFAULT 0,
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_core_f01_state_f01_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_core_f01_state_f01_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_core_f01_state_f01_tenant_id_edge_slug_key`(`tenant_id`, `edge_slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f02_state_f02` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `pipeline_name` VARCHAR(191) NOT NULL,
    `attribution_model` VARCHAR(191) NOT NULL,
    `window_days` INTEGER NOT NULL DEFAULT 30,
    `max_concurrency` INTEGER NOT NULL DEFAULT 16,
    `backpressure_threshold` INTEGER NOT NULL DEFAULT 1000,
    `total_revenue_cents` INTEGER NOT NULL DEFAULT 0,
    `total_conversions` INTEGER NOT NULL DEFAULT 0,
    `checksum_sha256` VARCHAR(191) NOT NULL,
    `touchpoints_json` JSON NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_core_f02_state_f02_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_core_f02_state_f02_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_core_f02_state_f02_tenant_id_pipeline_name_key`(`tenant_id`, `pipeline_name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f03_state_f03` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `hostname` VARCHAR(191) NOT NULL,
    `cert_status` VARCHAR(191) NOT NULL DEFAULT 'pending_dns',
    `issuer` VARCHAR(191) NOT NULL DEFAULT 'letsencrypt',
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

    INDEX `bitlishortener_core_f03_state_f03_tenant_id_cert_status_idx`(`tenant_id`, `cert_status`),
    INDEX `bitlishortener_core_f03_state_f03_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_core_f03_state_f03_tenant_id_hostname_key`(`tenant_id`, `hostname`),
    PRIMARY KEY (`id`)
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
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_core_f04_state_f04_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_core_f04_state_f04_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_core_f04_state_f04_tenant_id_label_key`(`tenant_id`, `label`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_core_f05_state_f05` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `program_name` VARCHAR(191) NOT NULL,
    `partner_id` VARCHAR(191) NOT NULL,
    `commission_bps` INTEGER NOT NULL,
    `currency` VARCHAR(191) NOT NULL DEFAULT 'USD',
    `rule_dag_nodes_json` JSON NOT NULL,
    `rule_dag_edges_json` JSON NOT NULL,
    `rule_digest_sha256` VARCHAR(191) NOT NULL,
    `total_accrued_cents` INTEGER NOT NULL DEFAULT 0,
    `last_ledger_hash` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `version` INTEGER NOT NULL DEFAULT 1,
    `created_by` VARCHAR(191) NOT NULL,
    `updated_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bitlishortener_core_f05_state_f05_tenant_id_status_idx`(`tenant_id`, `status`),
    INDEX `bitlishortener_core_f05_state_f05_tenant_id_updated_at_idx`(`tenant_id`, `updated_at`),
    UNIQUE INDEX `bitlishortener_core_f05_state_f05_tenant_id_program_name_par_key`(`tenant_id`, `program_name`, `partner_id`),
    PRIMARY KEY (`id`)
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

    INDEX `bitlishortener_r29_idempotency_keys_tenant_id_created_at_idx`(`tenant_id`, `created_at`),
    UNIQUE INDEX `bitlishortener_r29_idempotency_keys_tenant_id_route_key_idem_key`(`tenant_id`, `route_key`, `idemp_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bitlishortener_r29_audit_ledger` (
    `id` VARCHAR(191) NOT NULL,
    `tenant_id` VARCHAR(191) NOT NULL,
    `feature_code` VARCHAR(191) NOT NULL,
    `entity_id` VARCHAR(191) NOT NULL,
    `actor_id` VARCHAR(191) NOT NULL,
    `action` VARCHAR(191) NOT NULL,
    `amount_cents` INTEGER NOT NULL DEFAULT 0,
    `payload_json` JSON NOT NULL,
    `prev_hash` VARCHAR(191) NOT NULL,
    `entry_hash` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `bitlishortener_r29_audit_ledger_tenant_id_feature_code_creat_idx`(`tenant_id`, `feature_code`, `created_at`),
    INDEX `bitlishortener_r29_audit_ledger_tenant_id_entity_id_idx`(`tenant_id`, `entity_id`),
    UNIQUE INDEX `r29_single_successor`(`tenant_id`, `feature_code`, `prev_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
