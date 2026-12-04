CREATE TYPE "media_access_scope" AS ENUM ('PUBLIC_MEDIA', 'PRIVATE_EVIDENCE');
CREATE TYPE "media_scan_status" AS ENUM ('NOT_REQUIRED', 'PENDING', 'CLEAN', 'INFECTED');

ALTER TABLE "media_assets"
  ADD COLUMN "access_scope" "media_access_scope" NOT NULL DEFAULT 'PUBLIC_MEDIA',
  ADD COLUMN "scan_status" "media_scan_status" NOT NULL DEFAULT 'NOT_REQUIRED';

ALTER TABLE "vybe_provider_evidence"
  ALTER COLUMN "storage_reference" DROP NOT NULL,
  ADD COLUMN "media_asset_id" UUID,
  ADD COLUMN "legacy_status_snapshot" VARCHAR(32);

UPDATE "vybe_provider_evidence"
SET "legacy_status_snapshot" = "status"::text,
    "status" = 'REUPLOAD_REQUIRED'
WHERE "media_asset_id" IS NULL
  AND "status" <> 'SUPERSEDED';

ALTER TABLE "vybe_provider_evidence"
  ADD CONSTRAINT "vybe_provider_evidence_media_asset_id_fkey"
  FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "vybe_provider_evidence_media_asset_id_key"
  ON "vybe_provider_evidence"("media_asset_id");

ALTER TABLE "media_assets"
  ADD CONSTRAINT "media_assets_private_evidence_no_url_check"
    CHECK ("access_scope" <> 'PRIVATE_EVIDENCE' OR "secure_url" IS NULL),
  ADD CONSTRAINT "media_assets_private_evidence_scan_check"
    CHECK (
      "access_scope" <> 'PRIVATE_EVIDENCE'
      OR "status" <> 'ACTIVE'
      OR (
        "scan_status" = 'CLEAN'
        AND "cloudinary_asset_id" IS NOT NULL
        AND "uploaded_at" IS NOT NULL
      )
    ),
  ADD CONSTRAINT "media_assets_private_evidence_purpose_check"
    CHECK ("access_scope" <> 'PRIVATE_EVIDENCE' OR "purpose" = 'VYBE_PROVIDER_EVIDENCE');
