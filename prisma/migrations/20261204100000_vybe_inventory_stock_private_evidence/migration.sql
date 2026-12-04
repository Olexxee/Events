INSERT INTO "vybe_inventory_evidence" (
  "id", "organization_id", "resource_type", "resource_id",
  "evidence_purpose", "media_asset_id", "legacy_reference", "status",
  "created_by_user_id", "created_at", "superseded_at"
)
SELECT gen_random_uuid(), profile."organization_id",
  'INVENTORY_ALLOCATION', allocation."id", 'INVENTORY_ALLOCATION',
  NULL, allocation."evidence_reference", 'LEGACY_UNVERIFIED',
  allocation."actor_user_id", allocation."created_at", NULL
FROM "vybe_inventory_allocations" allocation
JOIN "vybe_inventory_pools" pool ON pool."id" = allocation."pool_id"
JOIN "vybe_offerings" offering ON offering."id" = pool."offering_id"
JOIN "vybe_provider_profiles" profile
  ON profile."id" = offering."provider_profile_id";

INSERT INTO "vybe_inventory_evidence" (
  "id", "organization_id", "resource_type", "resource_id",
  "evidence_purpose", "media_asset_id", "legacy_reference", "status",
  "created_by_user_id", "created_at", "superseded_at"
)
SELECT gen_random_uuid(), profile."organization_id",
  'STOCK_MOVEMENT', movement."id", 'STOCK_MOVEMENT',
  NULL, movement."evidence_reference", 'LEGACY_UNVERIFIED',
  movement."actor_user_id", movement."created_at", NULL
FROM "vybe_stock_movements" movement
JOIN "vybe_fulfilment_locations" location
  ON location."id" = movement."location_id"
JOIN "vybe_provider_profiles" profile
  ON profile."id" = location."provider_profile_id"
WHERE movement."evidence_reference" IS NOT NULL;

ALTER TABLE "vybe_inventory_allocations"
  DROP COLUMN "evidence_reference";
ALTER TABLE "vybe_stock_movements"
  DROP COLUMN "evidence_reference";
