-- Vybe Verification Materials — post-reset baseline check
-- Read-only. Run against the database that was reset, using a read-only role.
-- This does not replace the full cross-environment reconciliation.

BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '2s';

-- 1. Provider ownership foundation.
SELECT
  (SELECT COUNT(*) FROM vybe_provider_profiles) AS provider_profiles,
  (SELECT COUNT(*) FROM vybe_provider_entities) AS provider_entities,
  (SELECT COUNT(*) FROM organizations) AS organizations;

-- 2. Current inventory verification-material ledger baseline.
SELECT
  COUNT(*) AS total_rows,
  COUNT(*) FILTER (WHERE status = 'ACTIVE') AS active_rows,
  COUNT(*) FILTER (WHERE status = 'SUPERSEDED') AS superseded_rows,
  COUNT(*) FILTER (WHERE status = 'LEGACY_UNVERIFIED') AS legacy_unverified_rows,
  COUNT(*) FILTER (WHERE organization_id IS NOT NULL) AS organization_owned_rows
FROM vybe_inventory_evidence;

-- 3. Current media baseline, grouped without exposing URLs or file contents.
SELECT
  purpose,
  access_scope,
  status,
  scan_status,
  COUNT(*) AS asset_count,
  COUNT(*) FILTER (
    WHERE organization_id IS NOT NULL AND provider_entity_id IS NULL
  ) AS organization_owned,
  COUNT(*) FILTER (
    WHERE organization_id IS NULL AND provider_entity_id IS NOT NULL
  ) AS entity_owned,
  COUNT(*) FILTER (
    WHERE organization_id IS NOT NULL AND provider_entity_id IS NOT NULL
  ) AS dual_owned_invalid,
  COUNT(*) FILTER (
    WHERE organization_id IS NULL AND provider_entity_id IS NULL
  ) AS ownerless_invalid
FROM media_assets
GROUP BY purpose, access_scope, status, scan_status
ORDER BY purpose, access_scope, status, scan_status;

-- 4. Inventory/resource table counts. These counts help distinguish a full
-- application-data reset from a selective reset; they do not imply ownership validity.
SELECT 'vybe_offerings' AS table_name, COUNT(*) AS row_count FROM vybe_offerings
UNION ALL
SELECT 'vybe_inventory_pools', COUNT(*) FROM vybe_inventory_pools
UNION ALL
SELECT 'vybe_inventory_allocations', COUNT(*) FROM vybe_inventory_allocations
UNION ALL
SELECT 'vybe_sellable_variants', COUNT(*) FROM vybe_sellable_variants
UNION ALL
SELECT 'vybe_fulfilment_locations', COUNT(*) FROM vybe_fulfilment_locations
UNION ALL
SELECT 'vybe_stock_balances', COUNT(*) FROM vybe_stock_balances
UNION ALL
SELECT 'vybe_stock_movements', COUNT(*) FROM vybe_stock_movements
UNION ALL
SELECT 'vybe_accommodation_room_categories', COUNT(*) FROM vybe_accommodation_room_categories
UNION ALL
SELECT 'vybe_accommodation_allocations', COUNT(*) FROM vybe_accommodation_allocations
UNION ALL
SELECT 'vybe_time_slot_occurrences', COUNT(*) FROM vybe_time_slot_occurrences
UNION ALL
SELECT 'vybe_time_slot_resources', COUNT(*) FROM vybe_time_slot_resources
ORDER BY table_name;

-- 5. Latest migration history. This confirms the database's recorded migration
-- baseline; compare it with the repository's prisma/migrations directory.
SELECT
  migration_name,
  started_at,
  finished_at,
  rolled_back_at,
  applied_steps_count
FROM _prisma_migrations
ORDER BY finished_at DESC NULLS LAST, started_at DESC
LIMIT 20;

COMMIT;
