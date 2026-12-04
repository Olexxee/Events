-- Preserve historical accommodation references as unverified evidence records.
-- New writes attach validated private MediaAsset records through the shared ledger.
INSERT INTO "vybe_inventory_evidence" (
  "id", "organization_id", "resource_type", "resource_id", "evidence_purpose",
  "media_asset_id", "legacy_reference", "status", "created_by_user_id", "created_at"
)
SELECT gen_random_uuid(), profile."organization_id",
       'ACCOMMODATION_ROOM_CATEGORY', category."id", 'ACCOMMODATION_ROOM_CAPACITY',
       NULL, category."physical_unit_count_evidence_reference", 'LEGACY_UNVERIFIED',
       NULL, category."updated_at"
  FROM "vybe_accommodation_room_categories" category
  JOIN "vybe_provider_profiles" profile ON profile."id" = category."provider_profile_id"
 WHERE category."physical_unit_count_evidence_reference" IS NOT NULL;

INSERT INTO "vybe_inventory_evidence" (
  "id", "organization_id", "resource_type", "resource_id", "evidence_purpose",
  "media_asset_id", "legacy_reference", "status", "created_by_user_id", "created_at"
)
SELECT gen_random_uuid(), profile."organization_id",
       'ACCOMMODATION_ALLOCATION', allocation."id", 'ACCOMMODATION_ALLOCATION',
       NULL, allocation."evidence_reference", 'LEGACY_UNVERIFIED',
       allocation."created_by_user_id", allocation."created_at"
  FROM "vybe_accommodation_allocations" allocation
  JOIN "vybe_accommodation_room_categories" category ON category."id" = allocation."room_category_id"
  JOIN "vybe_provider_profiles" profile ON profile."id" = category."provider_profile_id"
 WHERE allocation."evidence_reference" IS NOT NULL;

INSERT INTO "vybe_inventory_evidence" (
  "id", "organization_id", "resource_type", "resource_id", "evidence_purpose",
  "media_asset_id", "legacy_reference", "status", "created_by_user_id", "created_at"
)
SELECT gen_random_uuid(), profile."organization_id",
       'ACCOMMODATION_ADJUSTMENT', adjustment."id", 'ACCOMMODATION_ADJUSTMENT',
       NULL, adjustment."evidence_reference", 'LEGACY_UNVERIFIED',
       adjustment."actor_user_id", adjustment."created_at"
  FROM "vybe_accommodation_allocation_adjustments" adjustment
  JOIN "vybe_accommodation_allocation_nights" night ON night."id" = adjustment."allocation_night_id"
  JOIN "vybe_accommodation_room_categories" category ON category."id" = night."room_category_id"
  JOIN "vybe_provider_profiles" profile ON profile."id" = category."provider_profile_id"
 WHERE adjustment."evidence_reference" IS NOT NULL;

-- Keep nullable columns temporarily for rolling-deployment compatibility, but clear
-- their values so no raw storage reference remains available to application reads.
UPDATE "vybe_accommodation_room_categories"
   SET "physical_unit_count_evidence_reference" = NULL
 WHERE "physical_unit_count_evidence_reference" IS NOT NULL;
UPDATE "vybe_accommodation_allocations"
   SET "evidence_reference" = NULL
 WHERE "evidence_reference" IS NOT NULL;
UPDATE "vybe_accommodation_allocation_adjustments"
   SET "evidence_reference" = NULL
 WHERE "evidence_reference" IS NOT NULL;
