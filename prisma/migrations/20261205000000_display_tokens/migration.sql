-- =============================================================================
--  Display tokens: a home's touch display (the Orange Pi panel,
--  stack-client/display) authenticates with a per-home machine token. Only
--  the SHA-256 of the raw `dsp_…` value is stored; it is shown once.
--  `organization_id` is a copy for scoping without a join (the API checks it
--  matches the home's on every request). Deleting the home or organization
--  deletes its displays; deleting the creator keeps them (created_by → NULL).
--
--  command_executions.display_token_id: which display sent a command
--  (source = 'display'); SET NULL when the display token is deleted.
--  Plain btree tables (NOT hypertables). Purely additive.
--  Spec: docs/superpowers/specs/2026-12-05-home-display-design.md
-- =============================================================================

CREATE TABLE IF NOT EXISTS "display_tokens" (
  "id"              TEXT           NOT NULL,
  "organization_id" TEXT           NOT NULL,
  "home_id"         TEXT           NOT NULL,
  "name"            VARCHAR(80)    NOT NULL,
  "token_hash"      VARCHAR(64)    NOT NULL,
  "token_prefix"    VARCHAR(12)    NOT NULL,
  "allow_control"   BOOLEAN        NOT NULL DEFAULT true,
  "allow_critical"  BOOLEAN        NOT NULL DEFAULT true,
  "created_by"      TEXT,
  "last_used_at"    TIMESTAMPTZ(6),
  "revoked_at"      TIMESTAMPTZ(6),
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_display_token_id" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_display_token_hash"
  ON "display_tokens" ("token_hash");
CREATE INDEX IF NOT EXISTS "idx_display_token_home_active"
  ON "display_tokens" ("home_id", "revoked_at");
CREATE INDEX IF NOT EXISTS "idx_display_token_organization"
  ON "display_tokens" ("organization_id");

ALTER TABLE "display_tokens"
  ADD CONSTRAINT "display_tokens_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations" ("id")
  ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "display_tokens"
  ADD CONSTRAINT "display_tokens_home_id_fkey"
  FOREIGN KEY ("home_id") REFERENCES "homes" ("id")
  ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "display_tokens"
  ADD CONSTRAINT "display_tokens_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users" ("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "command_executions"
  ADD COLUMN IF NOT EXISTS "display_token_id" TEXT;
ALTER TABLE "command_executions"
  ADD CONSTRAINT "command_executions_display_token_id_fkey"
  FOREIGN KEY ("display_token_id") REFERENCES "display_tokens" ("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;
