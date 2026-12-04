CREATE TYPE "vybe_inventory_evidence_resource_type" AS ENUM (
  'INVENTORY_ALLOCATION',
  'STOCK_MOVEMENT',
  'ACCOMMODATION_ROOM_CATEGORY',
  'ACCOMMODATION_ALLOCATION',
  'ACCOMMODATION_ADJUSTMENT',
  'TIME_SLOT_OCCURRENCE',
  'TIME_SLOT_RESOURCE_GROUP',
  'TIME_SLOT_RESOURCE',
  'TIME_SLOT_RESOURCE_GROUP_MEMBER'
);

CREATE TYPE "vybe_inventory_evidence_purpose" AS ENUM (
  'INVENTORY_ALLOCATION',
  'STOCK_MOVEMENT',
  'ACCOMMODATION_ROOM_CAPACITY',
  'ACCOMMODATION_ALLOCATION',
  'ACCOMMODATION_ADJUSTMENT',
  'TIME_SLOT_SUPPLY'
);

CREATE TYPE "vybe_inventory_evidence_status" AS ENUM (
  'ACTIVE',
  'SUPERSEDED',
  'LEGACY_UNVERIFIED'
);

ALTER TABLE "media_assets"
  DROP CONSTRAINT "media_assets_private_evidence_purpose_check",
  ADD CONSTRAINT "media_assets_private_evidence_purpose_check"
    CHECK (
      "access_scope" <> 'PRIVATE_EVIDENCE'
      OR "purpose" IN (
        'VYBE_PROVIDER_EVIDENCE',
        'VYBE_INVENTORY_EVIDENCE'
      )
    );

CREATE TABLE "vybe_inventory_evidence" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "resource_type" "vybe_inventory_evidence_resource_type" NOT NULL,
  "resource_id" UUID NOT NULL,
  "evidence_purpose" "vybe_inventory_evidence_purpose" NOT NULL,
  "media_asset_id" UUID,
  "legacy_reference" VARCHAR(2000),
  "status" "vybe_inventory_evidence_status" NOT NULL DEFAULT 'ACTIVE',
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "superseded_at" TIMESTAMPTZ(6),
  CONSTRAINT "vybe_inventory_evidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vybe_inventory_evidence_legacy_shape_check"
    CHECK (
      (
        "status" = 'LEGACY_UNVERIFIED'
        AND "media_asset_id" IS NULL
        AND "legacy_reference" IS NOT NULL
      )
      OR (
        "status" IN ('ACTIVE', 'SUPERSEDED')
        AND "media_asset_id" IS NOT NULL
        AND "legacy_reference" IS NULL
      )
    ),
  CONSTRAINT "vybe_inventory_evidence_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_inventory_evidence_media_asset_id_fkey"
    FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_inventory_evidence_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "vybe_inventory_evidence_media_asset_id_key"
  ON "vybe_inventory_evidence"("media_asset_id");

CREATE UNIQUE INDEX "vybe_inventory_evidence_one_active_resource_purpose_key"
  ON "vybe_inventory_evidence"(
    "resource_type",
    "resource_id",
    "evidence_purpose"
  )
  WHERE "status" = 'ACTIVE';

CREATE INDEX "vybe_inventory_evidence_organization_resource_status_idx"
  ON "vybe_inventory_evidence"(
    "organization_id",
    "resource_type",
    "resource_id",
    "status"
  );

CREATE INDEX "vybe_inventory_evidence_resource_purpose_status_idx"
  ON "vybe_inventory_evidence"(
    "resource_type",
    "resource_id",
    "evidence_purpose",
    "status"
  );
