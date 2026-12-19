# Vybe Verification Materials — Post-Reset Baseline

**Status:** Reconciliation addendum; no schema migration or application-code change.
**Context:** The database was reset while retaining its existing schema.
**Related design:** [B2.1 design](./VYBE_PROVIDER_SCOPED_INVENTORY_EVIDENCE_B2_1.md).

## 1. What the reset changes — and what it does not

The reset changes the data baseline of the database that was reset. It does not change the Prisma schema, deployed migration history, authorization requirements, or the schema/data state of any other environment.

The current schema still has these relevant constraints:

- `VybeProviderProfile` is the common provider scope and has Organization or Provider Entity ownership.
- `MediaAsset` has explicit nullable `organization_id` and `provider_entity_id` ownership columns.
- `VybeInventoryEvidence.organization_id` is currently required and references Organization.
- Existing persisted media access-scope values and purpose strings remain implementation details. Product-facing terminology remains **Verification Materials**.

Therefore, do not infer that legacy compatibility can be removed merely because one database was reset.

## 2. Revised migration rule

Keep the B2.1 compatibility design until the target environments have been reconciled.

- If the reset target has zero inventory-ledger rows, that is evidence that this database currently has no ledger rows to preserve; it is not proof that staging, production, backups, or another deployment target is empty.
- If any target contains legacy Organization-owned rows, preserve them without guessing Provider Entity ownership.
- New records should be scoped to `providerProfileId`; resolve the actual Organization or Provider Entity owner from that profile and verify the media asset owner against it.
- Do not make `providerProfileId` non-nullable or remove `organizationId` compatibility based only on the reset target.
- Do not add a cleanup, ownership reassignment, or destructive enum rename to B2.1.

The first implementation migration should remain additive and backward-compatible unless a documented environment inventory proves a narrower safe contract and that contract is explicitly approved.

## 3. Post-reset baseline verification

The companion SQL file `docs/sql/VYBE_PROVIDER_VERIFICATION_MATERIALS_POST_RESET_BASELINE_B2_1.sql` is a read-only check for the reset database. It reports:

1. Counts of Provider Profiles and Provider Entities.
2. Counts of inventory verification-material ledger rows by status and owner shape.
3. Counts of media assets by purpose, access scope, status, scan state and owner shape.
4. Counts of the resource tables that later inventory work depends on.
5. The latest recorded Prisma migrations.

Run it only against the intended database using a read-only role. It contains catalog/data SELECTs in a READ ONLY transaction. It does not inspect file contents, expose media URLs, or mutate application data.

If the database connector is not available, the developer can run the script later from a workstation. No workstation-only step is required to continue repository design work.

## 4. Implementation gate

After the baseline output is available:

- Confirm whether the reset actually cleared the ledger and media rows.
- Confirm that the expected schema and migration history remain present.
- Reconcile every other environment that will receive the same migration.
- Keep legacy compatibility wherever any deployment target still has legacy rows.
- Then implement the Provider Profile-scoped ledger and owner-aware media pipeline in a separate implementation PR.

No production SQL write, schema migration, backfill, ownership reassignment, inventory mutation, booking rewrite, subscription work, or staffing work is authorized by this addendum.

## 5. Decision

The reset is treated as a new **data baseline**, not a new schema baseline. The architecture remains Provider Profile-scoped, with explicit Organization/Provider Entity media ownership and backward-compatible handling of any legacy ledger rows that exist in any target environment.
