-- =============================================================================
--  Home layout revisions: every saved version of a home's 3D layout, so an
--  earlier one can be restored. The API writes one per save, in the same
--  transaction as the save, and keeps the last 20 per layout.
--
--  `home_id` / `organization_id` are copies for scoping without a join; the
--  FK to home_layouts cascades, so deleting a layout (or its home or
--  organization) deletes its history. `source` is whitelisted by the API
--  (manual | template | assistant | restore).
--  Plain btree table (NOT a hypertable). Purely additive.
--  Spec: docs/superpowers/specs/2026-12-04-home-3d-design.md
-- =============================================================================

CREATE TABLE IF NOT EXISTS "home_layout_revisions" (
  "id"              TEXT           NOT NULL,
  "layout_id"       TEXT           NOT NULL,
  "home_id"         TEXT           NOT NULL,
  "organization_id" TEXT           NOT NULL,
  "version"         INTEGER        NOT NULL,
  "data"            JSONB          NOT NULL,
  "source"          VARCHAR(16)    NOT NULL,
  "created_by"      TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_home_layout_revision_id" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_home_layout_revision_version"
  ON "home_layout_revisions" ("layout_id", "version");
CREATE INDEX IF NOT EXISTS "idx_home_layout_revision_home"
  ON "home_layout_revisions" ("home_id", "version");

ALTER TABLE "home_layout_revisions"
  ADD CONSTRAINT "fk_home_layout_revision_layout"
  FOREIGN KEY ("layout_id") REFERENCES "home_layouts" ("id")
  ON DELETE CASCADE ON UPDATE NO ACTION;
