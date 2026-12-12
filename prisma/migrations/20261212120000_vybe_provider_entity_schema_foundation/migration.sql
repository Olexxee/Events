CREATE TYPE "vybe_provider_entity_ownership_type" AS ENUM ('INDIVIDUAL', 'BUSINESS');
CREATE TYPE "vybe_provider_entity_status" AS ENUM ('DRAFT', 'SUBMITTED', 'ACTIVE', 'SUSPENDED', 'CLOSED');

CREATE TABLE "vybe_provider_entities" (
  "id" UUID NOT NULL,
  "ownership_type" "vybe_provider_entity_ownership_type" NOT NULL,
  "status" "vybe_provider_entity_status" NOT NULL DEFAULT 'DRAFT',
  "display_name" VARCHAR(160) NOT NULL,
  "individual_owner_user_id" UUID,
  "business_legal_name" VARCHAR(200),
  "business_jurisdiction" VARCHAR(100),
  "business_registration_identifier" VARCHAR(120),
  "representative_user_id" UUID,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closed_at" TIMESTAMPTZ(6),
  CONSTRAINT "vybe_provider_entities_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vybe_provider_entities_individual_owner_fkey" FOREIGN KEY ("individual_owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_provider_entities_representative_fkey" FOREIGN KEY ("representative_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_provider_entities_display_name_check" CHECK (length(btrim("display_name")) > 0),
  CONSTRAINT "vybe_provider_entities_version_positive_check" CHECK ("version" > 0),
  CONSTRAINT "vybe_provider_entities_ownership_shape_check" CHECK (
    (
      "ownership_type" = 'INDIVIDUAL'
      AND "individual_owner_user_id" IS NOT NULL
      AND "representative_user_id" IS NULL
      AND "business_legal_name" IS NULL
      AND "business_jurisdiction" IS NULL
      AND "business_registration_identifier" IS NULL
    )
    OR
    (
      "ownership_type" = 'BUSINESS'
      AND "individual_owner_user_id" IS NULL
      AND "representative_user_id" IS NOT NULL
      AND "business_legal_name" IS NOT NULL
      AND length(btrim("business_legal_name")) > 0
      AND "business_jurisdiction" IS NOT NULL
      AND length(btrim("business_jurisdiction")) > 0
    )
  )
);

CREATE INDEX "vybe_provider_entities_individual_owner_status_idx" ON "vybe_provider_entities"("individual_owner_user_id", "status");
CREATE INDEX "vybe_provider_entities_representative_status_idx" ON "vybe_provider_entities"("representative_user_id", "status");
CREATE INDEX "vybe_provider_entities_type_status_created_idx" ON "vybe_provider_entities"("ownership_type", "status", "created_at");

-- Draft, submitted, active and suspended records all occupy the individual slot.
-- Explicit closure is required before another individual Provider Entity can be created.
CREATE UNIQUE INDEX "vybe_provider_entities_individual_owner_open_key"
  ON "vybe_provider_entities"("individual_owner_user_id")
  WHERE "ownership_type" = 'INDIVIDUAL' AND "individual_owner_user_id" IS NOT NULL AND "status" <> 'CLOSED';

ALTER TABLE "vybe_provider_profiles" ADD COLUMN "provider_entity_id" UUID;
ALTER TABLE "vybe_provider_profiles" ADD CONSTRAINT "vybe_provider_profiles_provider_entity_id_fkey"
  FOREIGN KEY ("provider_entity_id") REFERENCES "vybe_provider_entities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "vybe_provider_profiles_provider_entity_id_key"
  ON "vybe_provider_profiles"("provider_entity_id");
