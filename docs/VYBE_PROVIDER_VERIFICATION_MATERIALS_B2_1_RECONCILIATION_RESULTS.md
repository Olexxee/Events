# B2.1 Post-Reset and Cross-Environment Reconciliation Results

**Checked:** 2026-12-19  
**Neon project:** `holy-brook-86896225` (`event`)  
**Branch:** `production` (`br-lucky-base-bdlu4p12`)  
**Database:** `neondb`  
**Access mode:** read-only SQL queries; no application rows or schema were changed.

## 1. Environment inventory

- Neon organization: `org-falling-block-14904006`.
- The Events project has one branch in the connected Neon account: `production`, marked as the default branch.
- The other visible Neon projects are `matchset` and `logistic-hub`; neither is an Events environment.
- Render returned no Postgres instances in either connected account.
- No second Events staging or production database was identified in the connected account.

This is the complete set of Events database environments visible through the connected Neon account at the time of the check. If another Neon organization/account or external provider hosts an additional Events environment, it still needs its own reconciliation before rollout.

## 2. Post-reset baseline

The post-reset baseline queries returned:

| Area | Result |
|---|---:|
| Provider Profiles | 0 |
| Provider Entities | 0 |
| Organizations | 0 |
| Inventory Verification Materials ledger rows | 0 |
| ACTIVE ledger rows | 0 |
| SUPERSEDED ledger rows | 0 |
| LEGACY_UNVERIFIED ledger rows | 0 |
| MediaAsset rows | 0 |
| Vybe offerings | 0 |
| Inventory pools and allocations | 0 |
| Sellable variants | 0 |
| Fulfilment locations | 0 |
| Stock balances and movements | 0 |
| Accommodation room categories and allocations | 0 |
| Time-slot occurrences and resources | 0 |

The reset removed application data from the inspected tables while retaining the schema and migration history. This is consistent with the user's description of a data reset with schema retained.

## 3. Full reconciliation

All 13 read-only reconciliation queries completed successfully.

- Provider Profile invalid owner-shape rows: **0**.
- Provider Entity rows requiring owner-shape review: **0**.
- Inventory ledger rows requiring resource/profile/Organization reconciliation: **0**.
- Duplicate ACTIVE evidence rows: **0**.
- Ledger-to-MediaAsset ownership/access/purpose/status/scan mismatches: **0**.
- MediaAsset cross-attachment/reuse anomalies: **0**.
- Stock balance same-provider mismatches: **0**.
- Stock movement same-provider mismatches: **0**.
- Provider Entity MediaAsset owner/entity inconsistencies: **0**.

These zero-result checks are expected after the reset. They demonstrate that no residual application rows were found in the inspected tables; they do not prove that the ownership paths or service-layer authorization are correct. Those remain implementation and test responsibilities.

## 4. Schema facts confirmed from live PostgreSQL

### `vybe_inventory_evidence`

- `organization_id` is currently NOT NULL.
- No `provider_profile_id` column exists.
- Organization foreign key is present.
- Existing partial unique index enforces one ACTIVE row per `resource_type`, `resource_id`, and `evidence_purpose`.
- Unique `media_asset_id` index is present.
- Existing legacy-shape check distinguishes legacy reference rows from media-backed rows.

### `media_assets`

- `organization_id` and `provider_entity_id` are nullable owner columns.
- Existing CHECK requires exactly one owner.
- Provider Entity foreign key is present.
- Private asset checks prevent a secure URL, require approved purpose values, and require clean scan plus uploaded Cloudinary asset before activation.
- The current table already supports explicit Organization or Provider Entity ownership; this migration does not alter MediaAsset.

### `vybe_provider_profiles` and `vybe_provider_entities`

- Provider Profile already has nullable Organization and Provider Entity owner columns, an exactly-one-owner CHECK, and both foreign keys.
- Provider Entity ownership-shape CHECK and the individual-owner uniqueness index are present.

## 5. Migration history reconciliation

- Live `_prisma_migrations` row count: **46**.
- Repository `prisma/migrations` directory count on `main`: **46**.
- Latest applied migration: `20261216130000_vybe_provider_application_responses`.
- Latest applied timestamp: `2026-12-18T18:13:52.610Z`.
- No migration-count or latest-migration-name discrepancy was observed.

The full migration history was counted, and the latest applied migration was compared. A future deploy must still run Prisma's normal migration validation against the target branch.

## 6. B2.1b schema change prepared

The implementation branch adds:

1. Nullable `provider_profile_id` to `vybe_inventory_evidence`.
2. Nullable `organization_id` to preserve historical Organization-owned rows while allowing new Provider Profile-owned rows.
3. A Provider Profile foreign key.
4. An exactly-one-owner CHECK across `organization_id` and `provider_profile_id`.
5. An index on `provider_profile_id, resource_type, resource_id, status`.
6. A matching optional Prisma relation and reverse relation.

Existing Organization rows remain valid without backfill. New Entity-backed ledger rows can use `provider_profile_id` with `organization_id = NULL`. The existing one-ACTIVE-per-resource/purpose partial unique index is retained; resource ownership still must be resolved and validated in service code.

No MediaAsset columns, booking tables, stock ownership, subscription data, or production rows are changed by this migration.

## 7. Scope and remaining gate

This reconciliation covers the one Events Neon project/branch visible through the connected account. Before applying a migration to any additional environment, run the same reconciliation there.

The migration must be validated on a temporary Neon branch and through the repository's GitHub Actions Prisma validation, migration, format, typecheck, lint, test and build checks. The production Neon branch has not been modified.
