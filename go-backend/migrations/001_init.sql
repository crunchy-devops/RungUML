-- rungUML PostgreSQL 16 Document Schema (JSONB + GIN Indexes + TimescaleDB + pgvector + RBAC)
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TYPE runguml_role AS ENUM ('owner', 'editor', 'reviewer', 'viewer');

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
