ALTER TABLE "vybe_fulfilment_locations"
  ADD COLUMN "lifecycle_version" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "vybe_fulfilment_locations_lifecycle_version_positive"
    CHECK ("lifecycle_version" > 0);

ALTER TABLE "vybe_sellable_variants"
  ADD COLUMN "lifecycle_version" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "vybe_sellable_variants_lifecycle_version_positive"
    CHECK ("lifecycle_version" > 0);
