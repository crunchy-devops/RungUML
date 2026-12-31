-- rungUML PostgreSQL 16 Schema: JSON/JSONB + TimescaleDB + pgvector
-- Executed automatically on first database boot via /docker-entrypoint-initdb.d/

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;
CREATE EXTENSION IF NOT EXISTS vector;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'runguml_role') THEN
    CREATE TYPE runguml_role AS ENUM ('owner', 'editor', 'reviewer', 'viewer');
  END IF;
END
$$;

-- 1. Users, RBAC & TOTP 2FA (JSONB recovery codes & password history)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT,
  password_version INTEGER NOT NULL DEFAULT 1,
  password_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  role runguml_role NOT NULL DEFAULT 'editor',
  account_status TEXT NOT NULL DEFAULT 'active',
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  totp_secret_enc TEXT,
  totp_enrolled_at TIMESTAMPTZ,
  totp_last_step BIGINT,
  recovery_codes JSONB NOT NULL DEFAULT '[]'::jsonb,
  invite_token_hash TEXT,
  invite_expires_at TIMESTAMPTZ,
  login_count INTEGER NOT NULL DEFAULT 0,
  first_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. PlantUML Diagrams (JSONB metadata with GIN path_ops index)
CREATE TABLE IF NOT EXISTS diagrams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  diagram_type TEXT NOT NULL,
  source_puml TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_diagrams_metadata_gin
  ON diagrams USING GIN (metadata jsonb_path_ops);

-- 3. Wordcraft Living Documents (JSONB block arrays + metadata with GIN indexes)
CREATE TABLE IF NOT EXISTS wordcraft_docs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wordcraft_blocks_gin
  ON wordcraft_docs USING GIN (blocks jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_wordcraft_metadata_gin
  ON wordcraft_docs USING GIN (metadata jsonb_path_ops);

-- 4. Scoped Agentic CLI API Tokens
CREATE TABLE IF NOT EXISTS api_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  role runguml_role NOT NULL,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);

-- 5. TimescaleDB Hypertable: Time-series workspace audit & collaboration telemetry
CREATE TABLE IF NOT EXISTS audit_events (
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  event_id UUID NOT NULL DEFAULT gen_random_uuid(),
  actor_email TEXT NOT NULL,
  actor_role runguml_role NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (recorded_at, event_id)
);

SELECT create_hypertable('audit_events', by_range('recorded_at'), if_not_exists => TRUE);

CREATE INDEX IF NOT EXISTS idx_audit_events_action_time
  ON audit_events (action, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_events_payload_gin
  ON audit_events USING GIN (payload jsonb_path_ops);

-- 6. pgvector Semantic Index: Embeddings for PlantUML diagrams & Wordcraft blocks
CREATE TABLE IF NOT EXISTS workspace_embeddings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_type TEXT NOT NULL CHECK (resource_type IN ('diagram', 'document')),
  resource_id UUID NOT NULL,
  chunk_index INTEGER NOT NULL DEFAULT 0,
  content_excerpt TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  embedding vector(1536) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (resource_type, resource_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_workspace_embeddings_hnsw
  ON workspace_embeddings USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS idx_workspace_embeddings_metadata_gin
  ON workspace_embeddings USING GIN (metadata jsonb_path_ops);
