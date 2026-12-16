-- Provider Entity portfolio media is distinct from legacy Organization-owned
-- private evidence and from public MediaAttachment records.
CREATE TYPE "vybe_provider_portfolio_moderation_status" AS ENUM (
  'PENDING_REVIEW',
  'APPROVED',
  'REJECTED',
  'WITHDRAWN'
);

CREATE TYPE "vybe_provider_portfolio_publication_status" AS ENUM (
  'UNPUBLISHED',
  'PUBLISHED',
  'UNPUBLISHED_BY_PROVIDER',
  'TAKEN_DOWN'
);

-- The composite key allows the portfolio row to prove that its media asset
-- belongs to the same Provider Entity.
CREATE UNIQUE INDEX "media_assets_id_provider_entity_id_key"
  ON "media_assets"("id", "provider_entity_id");

CREATE TABLE "vybe_provider_portfolio_media" (
  "id" UUID NOT NULL,
  "provider_entity_id" UUID NOT NULL,
  "media_asset_id" UUID NOT NULL,
  "category" "vybe_category",
  "caption" VARCHAR(500),
  "alt_text" VARCHAR(250),
  "rights_attestation_version" VARCHAR(40) NOT NULL,
  "rights_attested_by_user_id" UUID NOT NULL,
  "rights_attested_at" TIMESTAMPTZ(6) NOT NULL,
  "moderation_status" "vybe_provider_portfolio_moderation_status" NOT NULL DEFAULT 'PENDING_REVIEW',
  "moderated_by_user_id" UUID,
  "moderated_at" TIMESTAMPTZ(6),
  "moderation_reason" VARCHAR(1000),
  "publication_status" "vybe_provider_portfolio_publication_status" NOT NULL DEFAULT 'UNPUBLISHED',
  "published_at" TIMESTAMPTZ(6),
  "unpublished_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "vybe_provider_portfolio_media_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vybe_provider_portfolio_media_entity_fkey"
    FOREIGN KEY ("provider_entity_id") REFERENCES "vybe_provider_entities"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_provider_portfolio_media_asset_entity_fkey"
    FOREIGN KEY ("media_asset_id", "provider_entity_id")
    REFERENCES "media_assets"("id", "provider_entity_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_provider_portfolio_media_rights_attestor_fkey"
    FOREIGN KEY ("rights_attested_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_provider_portfolio_media_moderator_fkey"
    FOREIGN KEY ("moderated_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vybe_provider_portfolio_media_moderation_actor_check"
    CHECK (
      "moderation_status" NOT IN ('APPROVED', 'REJECTED')
      OR ("moderated_by_user_id" IS NOT NULL AND "moderated_at" IS NOT NULL)
    ),
  CONSTRAINT "vybe_provider_portfolio_media_publication_check"
    CHECK (
      "publication_status" <> 'PUBLISHED'
      OR ("moderation_status" = 'APPROVED' AND "published_at" IS NOT NULL)
    ),
  CONSTRAINT "vybe_provider_portfolio_media_rights_version_check"
    CHECK (length(btrim("rights_attestation_version")) > 0)
);

CREATE UNIQUE INDEX "vybe_provider_portfolio_media_media_asset_key"
  ON "vybe_provider_portfolio_media"("media_asset_id");
CREATE UNIQUE INDEX "vybe_provider_portfolio_media_asset_entity_key"
  ON "vybe_provider_portfolio_media"("media_asset_id", "provider_entity_id");
CREATE INDEX "vybe_provider_portfolio_entity_moderation_created_idx"
  ON "vybe_provider_portfolio_media"("provider_entity_id", "moderation_status", "created_at");
CREATE INDEX "vybe_provider_portfolio_entity_publication_category_idx"
  ON "vybe_provider_portfolio_media"("provider_entity_id", "publication_status", "category", "created_at");
