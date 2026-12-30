ALTER TABLE "vybe_provider_portfolio_media"
  ADD COLUMN "display_order" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "is_cover" BOOLEAN NOT NULL DEFAULT FALSE;

WITH ordered_media AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "provider_entity_id"
      ORDER BY "created_at" ASC, "id" ASC
    ) - 1 AS position
  FROM "vybe_provider_portfolio_media"
)
UPDATE "vybe_provider_portfolio_media" AS media
SET "display_order" = ordered_media.position
FROM ordered_media
WHERE media."id" = ordered_media."id";

CREATE INDEX "vybe_provider_portfolio_entity_display_order_idx"
  ON "vybe_provider_portfolio_media"("provider_entity_id", "display_order", "created_at");

CREATE UNIQUE INDEX "vybe_provider_portfolio_one_cover_per_entity_idx"
  ON "vybe_provider_portfolio_media"("provider_entity_id")
  WHERE "is_cover" = TRUE;
