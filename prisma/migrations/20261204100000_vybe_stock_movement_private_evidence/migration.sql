-- Preserve historical caller-supplied references as unverified audit history.
-- New stock movements attach verified private MediaAsset records through the evidence ledger.
INSERT INTO "vybe_inventory_evidence" (
  "id",
  "organization_id",
  "resource_type",
  "resource_id",
  "evidence_purpose",
  "media_asset_id",
  "legacy_reference",
  "status",
  "created_by_user_id",
  "created_at"
)
SELECT
  gen_random_uuid(),
  profile."organization_id",
  'STOCK_MOVEMENT',
  movement."id",
  'STOCK_MOVEMENT',
  NULL,
  movement."evidence_reference",
  'LEGACY_UNVERIFIED',
  movement."actor_user_id",
  movement."created_at"
FROM "vybe_stock_movements" AS movement
JOIN "vybe_sellable_variants" AS variant
  ON variant."id" = movement."variant_id"
JOIN "vybe_offerings" AS offering
  ON offering."id" = variant."offering_id"
JOIN "vybe_provider_profiles" AS profile
  ON profile."id" = offering."provider_profile_id"
WHERE movement."evidence_reference" IS NOT NULL;

ALTER TABLE "vybe_stock_movements"
  DROP COLUMN "evidence_reference";
