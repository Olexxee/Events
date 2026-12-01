CREATE TABLE "media_attachments" (
  "id" UUID NOT NULL,
  "media_asset_id" UUID NOT NULL,
  "event_id" UUID,
  "offering_version_id" UUID,
  "organization_id" UUID,
  "role" VARCHAR(24) NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_attachments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "media_attachments_target_exactly_one_check"
    CHECK (num_nonnulls("event_id", "offering_version_id", "organization_id") = 1),
  CONSTRAINT "media_attachments_role_target_check"
    CHECK (
      ("event_id" IS NOT NULL AND "role" IN ('COVER', 'GALLERY')) OR
      ("offering_version_id" IS NOT NULL AND "role" = 'GALLERY') OR
      ("organization_id" IS NOT NULL AND "role" IN ('BRAND_LOGO', 'BRAND_COVER'))
    ),
  CONSTRAINT "media_attachments_media_asset_id_fkey"
    FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "media_attachments_event_id_fkey"
    FOREIGN KEY ("event_id") REFERENCES "events"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "media_attachments_offering_version_id_fkey"
    FOREIGN KEY ("offering_version_id") REFERENCES "vybe_offering_versions"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "media_attachments_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "media_attachments_event_asset_key"
  ON "media_attachments"("event_id", "media_asset_id");
CREATE UNIQUE INDEX "media_attachments_offering_version_asset_key"
  ON "media_attachments"("offering_version_id", "media_asset_id");
CREATE UNIQUE INDEX "media_attachments_organization_asset_key"
  ON "media_attachments"("organization_id", "media_asset_id");
CREATE INDEX "media_attachments_event_role_order_idx"
  ON "media_attachments"("event_id", "role", "sort_order");
CREATE INDEX "media_attachments_offering_version_role_order_idx"
  ON "media_attachments"("offering_version_id", "role", "sort_order");
CREATE INDEX "media_attachments_organization_role_order_idx"
  ON "media_attachments"("organization_id", "role", "sort_order");
