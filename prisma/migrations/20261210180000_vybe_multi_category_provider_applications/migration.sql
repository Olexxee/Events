ALTER TABLE "vybe_provider_applications"
  ADD COLUMN "application_group_id" UUID;

CREATE INDEX "vybe_provider_applications_group_category_idx"
  ON "vybe_provider_applications"("application_group_id", "category");

CREATE UNIQUE INDEX "vybe_provider_applications_group_category_key"
  ON "vybe_provider_applications"("application_group_id", "category")
  WHERE "application_group_id" IS NOT NULL;
