-- Vybe Provider Verification Materials — B2.1 read-only reconciliation
-- Run against the target database using a read-only database role.
-- This script contains SELECT statements only and opens a READ ONLY transaction.
-- It does not create, update, delete, lock, or reassign application records.

BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '2s';

-- 1. Provider Profile owner-shape summary. Every profile must have exactly one owner.
SELECT
  COUNT(*) AS total_profiles,
  COUNT(*) FILTER (WHERE organization_id IS NOT NULL AND provider_entity_id IS NULL) AS organization_owned,
  COUNT(*) FILTER (WHERE organization_id IS NULL AND provider_entity_id IS NOT NULL) AS entity_owned,
  COUNT(*) FILTER (WHERE organization_id IS NOT NULL AND provider_entity_id IS NOT NULL) AS dual_owned_invalid,
  COUNT(*) FILTER (WHERE organization_id IS NULL AND provider_entity_id IS NULL) AS ownerless_invalid
FROM vybe_provider_profiles;

-- 2. Invalid Provider Profile owner shapes, with linked Entity lifecycle details.
SELECT
  p.id AS provider_profile_id,
  p.organization_id,
  p.provider_entity_id,
  e.ownership_type,
  e.status AS entity_status,
  e.individual_owner_user_id,
  e.representative_user_id
FROM vybe_provider_profiles p
LEFT JOIN vybe_provider_entities e ON e.id = p.provider_entity_id
WHERE (p.organization_id IS NULL) = (p.provider_entity_id IS NULL)
ORDER BY p.id;

-- 3. Provider Entity ownership-shape summary.
SELECT
  ownership_type,
  status,
  COUNT(*) AS entity_count,
  COUNT(*) FILTER (
    WHERE ownership_type = 'INDIVIDUAL'
      AND individual_owner_user_id IS NOT NULL
      AND representative_user_id IS NULL
  ) AS valid_individual_shape,
  COUNT(*) FILTER (
    WHERE ownership_type = 'BUSINESS'
      AND individual_owner_user_id IS NULL
      AND representative_user_id IS NOT NULL
  ) AS valid_business_shape
FROM vybe_provider_entities
GROUP BY ownership_type, status
ORDER BY ownership_type, status;

-- 4. Inventory ledger distribution by legacy owner, status, resource and media linkage.
SELECT
  resource_type,
  status,
  COUNT(*) AS row_count,
  COUNT(*) FILTER (WHERE media_asset_id IS NOT NULL) AS linked_media_count,
  COUNT(*) FILTER (WHERE legacy_reference IS NOT NULL) AS legacy_reference_count,
  COUNT(*) FILTER (WHERE superseded_at IS NOT NULL) AS superseded_timestamp_count
FROM vybe_inventory_evidence
GROUP BY resource_type, status
ORDER BY resource_type, status;

-- 5. Media asset owner-shape and access-state distribution.
SELECT
  access_scope,
  purpose,
  status,
  scan_status,
  COUNT(*) AS asset_count,
  COUNT(*) FILTER (WHERE organization_id IS NOT NULL AND provider_entity_id IS NULL) AS organization_owned,
  COUNT(*) FILTER (WHERE organization_id IS NULL AND provider_entity_id IS NOT NULL) AS entity_owned,
  COUNT(*) FILTER (WHERE organization_id IS NOT NULL AND provider_entity_id IS NOT NULL) AS dual_owned_invalid,
  COUNT(*) FILTER (WHERE organization_id IS NULL AND provider_entity_id IS NULL) AS ownerless_invalid,
  COUNT(*) FILTER (WHERE secure_url IS NOT NULL) AS has_secure_url,
  COUNT(*) FILTER (WHERE cloudinary_asset_id IS NOT NULL) AS has_cloudinary_asset
FROM media_assets
GROUP BY access_scope, purpose, status, scan_status
ORDER BY access_scope, purpose, status, scan_status;

-- 6. Existing inventory ledger rows whose Organization owner does not match the
-- resolved owner of the resource. Resource types are mapped using their current
-- canonical resource relationships. Unresolved resources are reported separately.
WITH resource_profiles AS (
  SELECT 'INVENTORY_ALLOCATION'::text AS resource_type, a.id AS resource_id,
         o.provider_profile_id, NULL::uuid AS secondary_provider_profile_id
  FROM vybe_inventory_allocations a
  JOIN vybe_inventory_pools p ON p.id = a.pool_id
  JOIN vybe_offerings o ON o.id = p.offering_id

  UNION ALL
  SELECT 'STOCK_MOVEMENT', m.id, o.provider_profile_id, l.provider_profile_id
  FROM vybe_stock_movements m
  JOIN vybe_stock_balances b ON b.id = m.balance_id
  JOIN vybe_sellable_variants v ON v.id = m.variant_id
  JOIN vybe_offerings o ON o.id = v.offering_id
  JOIN vybe_fulfilment_locations l ON l.id = m.location_id

  UNION ALL
  SELECT 'ACCOMMODATION_ROOM_CATEGORY', c.id, c.provider_profile_id, NULL::uuid
  FROM vybe_accommodation_room_categories c

  UNION ALL
  SELECT 'ACCOMMODATION_ALLOCATION', a.id, c.provider_profile_id, NULL::uuid
  FROM vybe_accommodation_allocations a
  JOIN vybe_accommodation_room_categories c ON c.id = a.room_category_id

  UNION ALL
  SELECT 'ACCOMMODATION_ADJUSTMENT', adj.id, c.provider_profile_id, NULL::uuid
  FROM vybe_accommodation_allocation_adjustments adj
  JOIN vybe_accommodation_allocation_nights n ON n.id = adj.allocation_night_id
  JOIN vybe_accommodation_room_categories c ON c.id = n.room_category_id

  UNION ALL
  SELECT 'TIME_SLOT_OCCURRENCE', occ.id, o.provider_profile_id, g.provider_profile_id
  FROM vybe_time_slot_occurrences occ
  JOIN vybe_offerings o ON o.id = occ.offering_id
  LEFT JOIN vybe_time_slot_resource_groups g ON g.id = occ.resource_group_id

  UNION ALL
  SELECT 'TIME_SLOT_RESOURCE_GROUP', g.id, g.provider_profile_id, o.provider_profile_id
  FROM vybe_time_slot_resource_groups g
  JOIN vybe_offerings o ON o.id = g.offering_id

  UNION ALL
  SELECT 'TIME_SLOT_RESOURCE', r.id, r.provider_profile_id, NULL::uuid
  FROM vybe_time_slot_resources r

  UNION ALL
  SELECT 'TIME_SLOT_RESOURCE_GROUP_MEMBER', gm.id, g.provider_profile_id, r.provider_profile_id
  FROM vybe_time_slot_resource_group_members gm
  JOIN vybe_time_slot_resource_groups g ON g.id = gm.resource_group_id
  JOIN vybe_time_slot_resources r ON r.id = gm.resource_id
)
SELECT
  ev.id AS inventory_verification_material_id,
  ev.resource_type,
  ev.resource_id,
  ev.organization_id AS ledger_organization_id,
  rp.provider_profile_id,
  pp.organization_id AS resource_organization_id,
  pp.provider_entity_id AS resource_provider_entity_id,
  rp.secondary_provider_profile_id,
  CASE
    WHEN rp.resource_id IS NULL THEN 'RESOURCE_NOT_RESOLVED'
    WHEN pp.id IS NULL THEN 'PROVIDER_PROFILE_NOT_FOUND'
    WHEN (pp.organization_id IS NOT NULL) = (pp.provider_entity_id IS NOT NULL) THEN 'PROFILE_OWNER_SHAPE_INVALID'
    WHEN ev.organization_id IS DISTINCT FROM pp.organization_id THEN 'LEGACY_ORGANIZATION_OWNER_MISMATCH'
    WHEN rp.secondary_provider_profile_id IS NOT NULL
      AND rp.secondary_provider_profile_id IS DISTINCT FROM rp.provider_profile_id
      THEN 'RESOURCE_CROSS_PROFILE_MISMATCH'
    ELSE 'MATCH'
  END AS reconciliation_result
FROM vybe_inventory_evidence ev
LEFT JOIN resource_profiles rp
  ON rp.resource_type = ev.resource_type::text
 AND rp.resource_id = ev.resource_id
LEFT JOIN vybe_provider_profiles pp ON pp.id = rp.provider_profile_id
WHERE rp.resource_id IS NULL
   OR pp.id IS NULL
   OR (pp.organization_id IS NOT NULL) = (pp.provider_entity_id IS NOT NULL)
   OR ev.organization_id IS DISTINCT FROM pp.organization_id
   OR (rp.secondary_provider_profile_id IS NOT NULL
       AND rp.secondary_provider_profile_id IS DISTINCT FROM rp.provider_profile_id)
ORDER BY ev.resource_type, ev.created_at, ev.id;

-- 7. Duplicate ACTIVE ledger rows for the same resource and purpose.
SELECT
  resource_type,
  resource_id,
  evidence_purpose,
  COUNT(*) AS active_count,
  ARRAY_AGG(id ORDER BY created_at, id) AS evidence_ids
FROM vybe_inventory_evidence
WHERE status = 'ACTIVE'
GROUP BY resource_type, resource_id, evidence_purpose
HAVING COUNT(*) > 1
ORDER BY active_count DESC, resource_type, resource_id;

-- 8. Media ownership mismatch between inventory ledger and attached asset.
SELECT
  ev.id AS inventory_verification_material_id,
  ev.organization_id AS ledger_organization_id,
  ev.resource_type,
  ev.resource_id,
  ev.media_asset_id,
  ma.organization_id AS asset_organization_id,
  ma.provider_entity_id AS asset_provider_entity_id,
  ma.owner_user_id,
  ma.purpose,
  ma.access_scope,
  ma.status,
  ma.scan_status,
  ma.secure_url
FROM vybe_inventory_evidence ev
JOIN media_assets ma ON ma.id = ev.media_asset_id
WHERE ma.organization_id IS DISTINCT FROM ev.organization_id
   OR ma.provider_entity_id IS NOT NULL
   OR ma.access_scope <> 'PRIVATE_EVIDENCE'
   OR ma.purpose <> 'VYBE_INVENTORY_EVIDENCE'
   OR ma.status <> 'ACTIVE'
   OR ma.scan_status <> 'CLEAN'
   OR ma.secure_url IS NOT NULL
ORDER BY ev.created_at, ev.id;

-- 9. Media asset cross-attachment/reuse checks.
SELECT
  ma.id AS media_asset_id,
  ma.organization_id,
  ma.provider_entity_id,
  ma.purpose,
  COUNT(DISTINCT ev.id) AS inventory_ledger_links,
  COUNT(DISTINCT pe.id) AS provider_application_links,
  COUNT(DISTINCT att.id) AS general_attachment_links
FROM media_assets ma
LEFT JOIN vybe_inventory_evidence ev ON ev.media_asset_id = ma.id
LEFT JOIN vybe_provider_evidence pe ON pe.media_asset_id = ma.id
LEFT JOIN media_attachments att ON att.media_asset_id = ma.id
GROUP BY ma.id, ma.organization_id, ma.provider_entity_id, ma.purpose
HAVING COUNT(DISTINCT ev.id) > 1
    OR (COUNT(DISTINCT ev.id) > 0 AND COUNT(DISTINCT pe.id) > 0)
    OR (COUNT(DISTINCT ev.id) > 0 AND COUNT(DISTINCT att.id) > 0)
ORDER BY ma.id;

-- 10. Same-provider integrity gaps in stock records.
-- These report mismatched existing relationships; they do not repair them.
SELECT
  b.id AS balance_id,
  b.variant_id,
  ov.provider_profile_id AS variant_provider_profile_id,
  b.location_id,
  l.provider_profile_id AS location_provider_profile_id
FROM vybe_stock_balances b
JOIN vybe_sellable_variants v ON v.id = b.variant_id
JOIN vybe_offerings ov ON ov.id = v.offering_id
JOIN vybe_fulfilment_locations l ON l.id = b.location_id
WHERE ov.provider_profile_id IS DISTINCT FROM l.provider_profile_id
ORDER BY b.id;

SELECT
  m.id AS movement_id,
  m.balance_id,
  b.variant_id AS balance_variant_id,
  m.variant_id AS movement_variant_id,
  b.location_id AS balance_location_id,
  m.location_id AS movement_location_id,
  ov.provider_profile_id AS variant_provider_profile_id,
  l.provider_profile_id AS location_provider_profile_id
FROM vybe_stock_movements m
JOIN vybe_stock_balances b ON b.id = m.balance_id
JOIN vybe_sellable_variants v ON v.id = m.variant_id
JOIN vybe_offerings ov ON ov.id = v.offering_id
JOIN vybe_fulfilment_locations l ON l.id = m.location_id
WHERE b.variant_id IS DISTINCT FROM m.variant_id
   OR b.location_id IS DISTINCT FROM m.location_id
   OR ov.provider_profile_id IS DISTINCT FROM l.provider_profile_id
ORDER BY m.id;

-- 11. Provider Entity media assets with owner/entity inconsistencies.
SELECT
  ma.id AS media_asset_id,
  ma.provider_entity_id,
  ma.organization_id,
  ma.owner_user_id,
  e.ownership_type,
  e.status AS entity_status,
  e.individual_owner_user_id,
  e.representative_user_id,
  ma.purpose,
  ma.access_scope,
  ma.status AS media_status,
  ma.scan_status
FROM media_assets ma
LEFT JOIN vybe_provider_entities e ON e.id = ma.provider_entity_id
WHERE ma.provider_entity_id IS NOT NULL
  AND (
    ma.organization_id IS NOT NULL
    OR e.id IS NULL
    OR (e.ownership_type = 'INDIVIDUAL'
        AND ma.owner_user_id IS DISTINCT FROM e.individual_owner_user_id)
    OR (e.ownership_type = 'BUSINESS'
        AND ma.owner_user_id IS DISTINCT FROM e.representative_user_id)
  )
ORDER BY ma.id;

-- 12. Current legacy evidence status counts, retained for before/after comparison.
SELECT status, COUNT(*) AS row_count
FROM vybe_inventory_evidence
GROUP BY status
ORDER BY status;

COMMIT;
