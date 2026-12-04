-- =============================================================================
--  Home layouts: the 3D layout of a home (levels, rooms, walls with doors and
--  windows, furniture, device placement). One row per home.
--
--  `data` is a HomeLayoutDoc (JSONB), validated by libs/home-layout before
--  every write — never stored unchecked. `version` is the optimistic-
--  concurrency counter: a PUT with a stale baseVersion gets 409.
--  Plain btree table (NOT a hypertable). Purely additive.
--  Spec: docs/superpowers/specs/2026-12-04-home-3d-design.md
-- =============================================================================

CREATE TABLE IF NOT EXISTS "home_layouts" (
  "id"              TEXT           NOT NULL,
  "home_id"         TEXT           NOT NULL,
  "organization_id" TEXT           NOT NULL,
  "schema_version"  INTEGER        NOT NULL DEFAULT 1,
  "version"         INTEGER        NOT NULL DEFAULT 1,
  "data"            JSONB          NOT NULL,
  "updated_by"      TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"      TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "pk_home_layout_id" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_home_layout_home"
  ON "home_layouts" ("home_id");
CREATE INDEX IF NOT EXISTS "idx_home_layout_organization"
  ON "home_layouts" ("organization_id");

ALTER TABLE "home_layouts"
  ADD CONSTRAINT "fk_home_layout_home"
  FOREIGN KEY ("home_id") REFERENCES "homes" ("id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "home_layouts"
  ADD CONSTRAINT "fk_home_layout_organization"
  FOREIGN KEY ("organization_id") REFERENCES "organizations" ("id")
  ON DELETE CASCADE ON UPDATE NO ACTION;
