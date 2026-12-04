ALTER TABLE "vybe_fulfilment_locations"
  ADD COLUMN "lifecycle_version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "vybe_sellable_variants"
  ADD COLUMN "lifecycle_version" INTEGER NOT NULL DEFAULT 1;
