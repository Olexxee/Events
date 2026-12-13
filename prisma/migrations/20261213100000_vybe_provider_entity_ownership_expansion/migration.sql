-- Expand Vybe ownership to support Organization-rooted legacy records and
-- independent Provider Entity records. Existing rows remain Organization-owned.
ALTER TABLE "vybe_provider_applications"
  ADD COLUMN "provider_entity_id" UUID,
  ALTER COLUMN "organization_id" DROP NOT NULL;

ALTER TABLE "vybe_provider_applications"
  ADD CONSTRAINT "vybe_provider_applications_provider_entity_id_fkey"
    FOREIGN KEY ("provider_entity_id") REFERENCES "vybe_provider_entities"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "vybe_provider_applications_exactly_one_owner_check"
    CHECK (("organization_id" IS NOT NULL) <> ("provider_entity_id" IS NOT NULL));

CREATE INDEX "vybe_provider_applications_entity_category_status_idx"
  ON "vybe_provider_applications"("provider_entity_id", "category", "status", "submitted_at");

ALTER TABLE "vybe_provider_profiles"
  ALTER COLUMN "organization_id" DROP NOT NULL,
  ADD CONSTRAINT "vybe_provider_profiles_exactly_one_owner_check"
    CHECK (("organization_id" IS NOT NULL) <> ("provider_entity_id" IS NOT NULL));

ALTER TABLE "media_assets"
  ADD COLUMN "provider_entity_id" UUID,
  ALTER COLUMN "organization_id" DROP NOT NULL;

ALTER TABLE "media_assets"
  ADD CONSTRAINT "media_assets_provider_entity_id_fkey"
    FOREIGN KEY ("provider_entity_id") REFERENCES "vybe_provider_entities"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "media_assets_exactly_one_owner_check"
    CHECK (("organization_id" IS NOT NULL) <> ("provider_entity_id" IS NOT NULL));

CREATE INDEX "media_assets_provider_entity_status_created_idx"
  ON "media_assets"("provider_entity_id", "status", "created_at");
