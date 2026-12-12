-- The application's Prisma datasource stays on MySQL. Run on the analytics DB.
BEGIN;
CREATE SCHEMA IF NOT EXISTS analytics;

CREATE TABLE IF NOT EXISTS analytics.links (
  workspace_id text NOT NULL,
  link_id text NOT NULL,
  created_at timestamptz(3) NOT NULL,
  domain text NOT NULL,
  key text NOT NULL,
  folder_id text NOT NULL DEFAULT '',
  tenant_id text NOT NULL DEFAULT '',
  tag_ids text[] NOT NULL DEFAULT '{}',
  deleted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (workspace_id, link_id)
);
CREATE INDEX IF NOT EXISTS analytics_links_created ON analytics.links (workspace_id, created_at);

-- A click can arrive before its metadata or outlive the original link. Keep
-- the workspace on the event so a transfer never reassigns historical data.
CREATE TABLE IF NOT EXISTS analytics.events (
  workspace_id text NOT NULL,
  link_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('click', 'lead', 'sale')),
  event_id text NOT NULL CHECK (event_id <> ''),
  occurred_at timestamptz(3) NOT NULL,
  payload jsonb NOT NULL,
  click_id text GENERATED ALWAYS AS (payload->>'click_id') STORED NOT NULL,
  customer_id text GENERATED ALWAYS AS (payload->>'customer_id') STORED,
  PRIMARY KEY (kind, event_id)
);
CREATE INDEX IF NOT EXISTS analytics_workspace_time ON analytics.events (workspace_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS analytics_link_time ON analytics.events (workspace_id, link_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS analytics_customer_time ON analytics.events (customer_id, occurred_at DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS analytics_sale_time ON analytics.events (workspace_id, link_id, customer_id, occurred_at) WHERE kind = 'sale';

-- Delivery and request logs have separate access paths and retention needs.
CREATE TABLE IF NOT EXISTS analytics.logs (
  kind text NOT NULL CHECK (kind IN ('api', 'webhook')),
  scope_id text NOT NULL,
  occurred_at timestamptz(3) NOT NULL,
  payload jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS analytics_logs_scope_time ON analytics.logs (kind, scope_id, occurred_at DESC);
COMMIT;
