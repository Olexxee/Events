-- Enforce one open application per Provider Entity and category.
-- Organization-owned applications retain their existing uniqueness behavior.
CREATE UNIQUE INDEX "vybe_provider_applications_entity_open_category_key"
  ON "vybe_provider_applications" ("provider_entity_id", "category")
  WHERE "provider_entity_id" IS NOT NULL
    AND "status" IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFORMATION');
