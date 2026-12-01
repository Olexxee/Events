CREATE TYPE "media_resource_type" AS ENUM ('IMAGE', 'VIDEO');
CREATE TYPE "media_asset_status" AS ENUM (
  'PENDING_UPLOAD',
  'ACTIVE',
  'EXPIRED',
  'REJECTED',
  'DELETED'
);

CREATE TABLE "media_assets" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "owner_user_id" UUID NOT NULL,
  "resource_type" "media_resource_type" NOT NULL,
  "purpose" VARCHAR(60) NOT NULL,
  "status" "media_asset_status" NOT NULL DEFAULT 'PENDING_UPLOAD',
  "public_id" VARCHAR(255) NOT NULL,
  "cloudinary_asset_id" VARCHAR(255),
  "secure_url" VARCHAR(2000),
  "format" VARCHAR(32),
  "bytes" INTEGER,
  "width" INTEGER,
  "height" INTEGER,
  "duration_seconds" DOUBLE PRECISION,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "uploaded_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "media_assets_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "media_assets_owner_user_id_fkey"
    FOREIGN KEY ("owner_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "media_assets_public_id_key" ON "media_assets"("public_id");
CREATE UNIQUE INDEX "media_assets_cloudinary_asset_id_key" ON "media_assets"("cloudinary_asset_id");
CREATE INDEX "media_assets_organization_status_created_idx"
  ON "media_assets"("organization_id", "status", "created_at");
CREATE INDEX "media_assets_owner_status_created_idx"
  ON "media_assets"("owner_user_id", "status", "created_at");
