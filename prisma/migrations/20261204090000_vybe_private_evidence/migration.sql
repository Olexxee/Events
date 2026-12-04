ALTER TYPE "media_resource_type" ADD VALUE IF NOT EXISTS 'DOCUMENT';
CREATE TYPE "media_access_scope" AS ENUM ('PUBLIC_MEDIA', 'PRIVATE_EVIDENCE');
CREATE TYPE "media_scan_status" AS ENUM ('NOT_REQUIRED', 'PENDING', 'CLEAN', 'INFECTED');
ALTER TYPE "vybe_evidence_status" ADD VALUE IF NOT EXISTS 'REUPLOAD_REQUIRED';

ALTER TABLE "media_assets"
  ADD COLUMN "access_scope" "media_access_scope" NOT NULL DEFAULT 'PUBLIC_MEDIA',
  ADD COLUMN "scan_status" "media_scan_status" NOT NULL DEFAULT 'NOT_REQUIRED';

ALTER TABLE "vybe_provider_evidence"
  ADD COLUMN "media_asset_id" UUID,
  ADD COLUMN "legacy_status_snapshot" VARCHAR(32);

UPDATE "vybe_provider_evidence"
SET "legacy_status_snapshot" = "status"::text,
    "status" = 'REUPLOAD_REQUIRED'
WHERE "media_asset_id" IS NULL;

ALTER TABLE "vybe_provider_evidence"
  ADD CONSTRAINT "vybe_provider_evidence_media_asset_id_fkey"
  FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "vybe_provider_evidence_media_asset_id_key"
  ON "vybe_provider_evidence"("media_asset_id");
