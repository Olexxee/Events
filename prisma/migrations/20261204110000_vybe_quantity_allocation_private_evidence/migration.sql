-- Preserve historical quantity-pool allocation references as unverified audit history.
-- New allocation operations attach verified private MediaAsset records through the evidence ledger.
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
  'INVENTORY_ALLOCATION',
  allocation."id",
  'INVENTORY_ALLOCATION',
  NULL,
  allocation."evidence_reference",
  'LEGACY_UNVERIFIED',
  allocation."actor_user_id",
  allocation."created_at"
FROM "vybe_inventory_allocations" AS allocation
JOIN "vybe_inventory_pools" AS pool
  ON pool."id" = allocation."pool_id"
JOIN "vybe_offerings" AS offering
  ON offering."id" = pool."offering_id"
JOIN "vybe_provider_profiles" AS profile
  ON profile."id" = offering."provider_profile_id"
WHERE allocation."evidence_reference" IS NOT NULL;

ALTER TABLE "vybe_inventory_allocations"
  DROP COLUMN "evidence_reference";
