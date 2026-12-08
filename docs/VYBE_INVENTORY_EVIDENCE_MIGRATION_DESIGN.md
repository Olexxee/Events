# Vybe Inventory Evidence — Domain Contract and Migration Plan

**Status:** Complete. Shared evidence-ledger foundation and all four domain migrations merged in [PR #89](https://github.com/Olexxee/Events/pull/89), [PR #90](https://github.com/Olexxee/Events/pull/90), [PR #91](https://github.com/Olexxee/Events/pull/91), [PR #92](https://github.com/Olexxee/Events/pull/92) and [PR #93](https://github.com/Olexxee/Events/pull/93). Main CI passed on merge commit `feee189` in [run #47333460928](https://github.com/Olexxee/Events/actions/runs/47333460928).  
**Scope:** Provider stock, accommodation, time-slot and inventory-allocation evidence  
**Prerequisite:** Private evidence backend in [PR #85](https://github.com/Olexxee/Events/pull/85) and upload/download rate limits in [PR #87](https://github.com/Olexxee/Events/pull/87)

## Executive finding

Provider-application and inventory-operation evidence now use the verified private media boundary. New stock movement, quantity-pool, accommodation and time-slot supply writes attach typed ledger evidence transactionally.

Legacy values are retained only as `LEGACY_UNVERIFIED` ledger history where source columns existed. Historical time-slot references remain in old audit/outbox metadata and were not synthetically backfilled. They must never be exposed as downloadable evidence or returned in provider DTOs.

The evidence migration is complete; provider inventory reads, lifecycle controls and category-specific publish readiness remain separate unfinished work.

## Implementation progress

- Food/beverage stock movements now accept an optional private mediaAssetId, validate and attach it through the shared evidence ledger in the same transaction, and compare the attachment during idempotent replay.
- Historical stock movement evidenceReference values are preserved as LEGACY_UNVERIFIED ledger rows before the raw column is removed.
- Stock movements without evidence remain valid; supplied evidence must be an active, clean private asset with the inventory evidence purpose.
- Quantity-pool allocation creation and adjustments now require a private media asset and attach it to the shared ledger in the same transaction.
- Historical allocation references are preserved as `LEGACY_UNVERIFIED` ledger rows before the raw column is removed.
- Room-capacity, accommodation-allocation and allocation-adjustment evidence now attach verified private assets through the shared ledger in the same transaction as each supply mutation.
- Time-slot occurrences, resource groups, resources and resource-group memberships now require private `mediaAssetId` uploads and attach `TIME_SLOT_SUPPLY` evidence atomically. Event metadata records only the evidence row ID; historical raw references remain in historical audit records and are not backfilled.
- Historical accommodation references are preserved as `LEGACY_UNVERIFIED` ledger rows; compatibility columns are nullable and cleared by migration. New API contracts accept only `mediaAssetId`.
- Room-night allocation readiness now requires an active ledger attachment with a verified media asset; legacy capacity references do not qualify.
- Time-slot occurrence, resource-group, resource and group-membership evidence migration is complete in PR #93.

## Current evidence-bearing operations

| Domain                                      | Current input/storage                                                                                                        | Required behavior                                                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Quantity-pool allocation                    | Migrated to `VybeInventoryEvidence`; legacy strings retained only as `LEGACY_UNVERIFIED`                                     | New allocation and adjustment require verified private inventory evidence                                          |
| Food/beverage stock movement                | `VybeStockMovement.evidenceReference` is optional and persisted                                                              | Preserve optionality; if supplied, it must be a verified private asset                                             |
| Accommodation room capacity                 | Migrated to `VybeInventoryEvidence`; nullable legacy column is cleared and retained temporarily for rolling compatibility    | New capacity declaration/update requires verified private evidence; readiness queries the active ledger attachment |
| Accommodation allocation                    | Migrated to `VybeInventoryEvidence`; nullable legacy column is cleared and retained temporarily for rolling compatibility    | New allocation requires verified private evidence                                                                  |
| Accommodation allocation adjustment/release | Adjustments and releases attach private evidence to the ledger; nullable legacy columns are cleared and retained temporarily | Each new adjustment/release requires verified private evidence                                                     |
| Time-slot occurrence                        | Migrated to `VybeInventoryEvidence`; event metadata stores only the evidence row ID                                          | New occurrences require verified private evidence                                                                  |
| Time-slot resource group                    | Migrated to `VybeInventoryEvidence`; event metadata stores only the evidence row ID                                          | New groups require verified private evidence                                                                       |
| Time-slot resource                          | Migrated to `VybeInventoryEvidence`; event metadata stores only the evidence row ID                                          | New resources require verified private evidence                                                                    |
| Time-slot resource-group membership         | Migrated to `VybeInventoryEvidence`; event metadata stores only the evidence row ID                                          | New memberships require verified private evidence                                                                  |

The accommodation allocation's `agreementReference` is separate from `evidenceReference`. Its exact business semantics have not been established by this audit; keep it unchanged and do not treat it as a file URL or download target without a separate decision.

## Approved shared-media boundary

Extend the existing private evidence service; do not create a second uploader or a second Cloudinary integration.

- Add the allowlisted private purpose `VYBE_INVENTORY_EVIDENCE` alongside `VYBE_PROVIDER_EVIDENCE`.
- Keep the same PDF/JPEG/PNG signature validation, 10 MiB limit, ClamAV fail-closed scanning and authenticated Cloudinary delivery.
- Keep private download URLs server-side and proxy downloads through the API.
- Reuse the PostgreSQL-backed upload/download token buckets from PR #87.
- Validate active organization ownership, active uploader membership, purpose, private scope, clean scan state, Cloudinary asset identity and upload timestamp before attachment.
- A private asset may be attached to one evidence record only. Its media asset ID is unique and cannot be reused across provider or inventory evidence.
- Do not return legacy references, Cloudinary public IDs, asset IDs or signed URLs in provider DTOs.

The upload endpoint may accept an allowlisted purpose field. The provider application flow remains restricted to `VYBE_PROVIDER_EVIDENCE`; inventory operations use `VYBE_INVENTORY_EVIDENCE`. The purpose is not inferred from a folder or filename.

## Evidence ledger model

Use one typed `VybeInventoryEvidence` ledger for the multiple inventory resource types rather than adding a different media upload or evidence table to every module.

Proposed fields:

- `id`: UUID primary key.
- `organizationId`: owning provider organization.
- `resourceType`: allowlisted enum identifying the domain record.
- `resourceId`: UUID of the domain record.
- `evidencePurpose`: allowlisted enum describing what the file proves.
- `mediaAssetId`: nullable unique FK to `MediaAsset`.
- `legacyReference`: nullable historical string, never returned or opened.
- `status`: `ACTIVE`, `SUPERSEDED`, `LEGACY_UNVERIFIED` or `REJECTED`.
- `createdByUserId`: nullable FK to the uploader; nullable only for migrated legacy rows.
- `createdAt` and `supersededAt`.

Initial resource types:

- `INVENTORY_ALLOCATION`
- `STOCK_MOVEMENT`
- `ACCOMMODATION_ROOM_CATEGORY`
- `ACCOMMODATION_ALLOCATION`
- `ACCOMMODATION_ADJUSTMENT`
- `TIME_SLOT_OCCURRENCE`
- `TIME_SLOT_RESOURCE_GROUP`
- `TIME_SLOT_RESOURCE`
- `TIME_SLOT_RESOURCE_GROUP_MEMBER`

Initial evidence purposes:

- `INVENTORY_ALLOCATION`
- `STOCK_MOVEMENT`
- `ACCOMMODATION_ROOM_CAPACITY`
- `ACCOMMODATION_ALLOCATION`
- `ACCOMMODATION_ADJUSTMENT`
- `TIME_SLOT_SUPPLY`

Database invariants:

1. A non-null `mediaAssetId` references one active, clean, authenticated private asset whose purpose is `VYBE_INVENTORY_EVIDENCE`.
2. `mediaAssetId` is unique; one uploaded file cannot be reused for another operation or provider application.
3. Only one `ACTIVE` evidence record exists for a given `resourceType + resourceId + evidencePurpose`. Enforce this with a PostgreSQL partial unique index.
4. `LEGACY_UNVERIFIED` rows have no `mediaAssetId` and retain their old string only in `legacyReference`.
5. New writes create the domain record and its evidence row in the same database transaction. If either fails, neither commits.
6. The polymorphic `resourceId` has no direct FK to every domain table. To contain that trade-off, resource types are enums, writes are transactional inside the owning domain module, and every download verifies that the target exists and belongs to the recorded organization.

## Legacy migration

Preserve history without pretending that old strings are verified files.

- Copy existing quantity-pool allocation references into `LEGACY_UNVERIFIED` evidence rows.
- Copy non-null stock-movement references into `LEGACY_UNVERIFIED` rows; stock movement evidence remains optional for new operations.
- Copy existing room-category capacity references, accommodation allocation references and accommodation adjustment references into `LEGACY_UNVERIFIED` rows.
- Preserve each old value in `legacyReference`, then remove the old storage-reference columns from the domain models.
- Time-slot supply references were written to event metadata rather than persisted on the resource models. Do not invent a backfill; retain those historical audit records and stop writing raw references in new events.
- Do not disable existing bookings or release existing inventory because an old reference is unverified. Existing allocations and holds continue under their current lifecycle.
- A legacy room-category reference does not satisfy new publish-readiness checks. The provider must upload verified private evidence before using that capacity for a new publish-ready offering.
- Historical allocation and movement rows remain readable as history, but the legacy reference itself is never exposed or downloadable.

## Transaction integration by module

### Quantity-pool inventory

- Replace `evidenceReference` with `mediaAssetId` in pool creation and allocation adjustment validators/controllers.
- Create the allocation row, then attach `INVENTORY_ALLOCATION` evidence to that allocation in the same transaction.
- Preserve existing allocation arithmetic, concurrency checks, idempotency and audit/outbox semantics.

### Food/beverage stock

- Replace optional `evidenceReference` with optional `mediaAssetId`.
- If supplied, attach `STOCK_MOVEMENT` evidence to the new movement in the same transaction.
- Keep the stock ledger append-only; do not turn evidence attachment into an inventory movement.

### Accommodation

- Room-category creation and physical-unit-count updates attach `ACCOMMODATION_ROOM_CAPACITY` evidence in the same transaction. Publish readiness queries an active ledger row with a non-null verified media asset; legacy evidence never satisfies readiness.
- Allocation creation attaches `ACCOMMODATION_ALLOCATION` evidence to the allocation in the same transaction.
- Night adjustments attach `ACCOMMODATION_ADJUSTMENT` evidence to the immutable adjustment record. Allocation release attaches the release evidence to the allocation resource because release currently has no separate immutable release record.
- Preserve the existing agreement reference and all room-night allocation, cutoff and cancellation semantics.

### Time slots

- [x] Replace the required `supplyEvidenceReference` input with `mediaAssetId`.
- [x] Attach `TIME_SLOT_SUPPLY` evidence to occurrences, resource groups, resources and group memberships in the same transaction as each mutation.
- [x] Event/outbox metadata contains the evidence record UUID and resource context, never a caller-supplied storage string or signed URL.
- [x] Preserve historical audit records without inventing a backfill: prior references existed only in event metadata, not on supply rows.

## Private evidence access

Add one provider-scoped download route:

`GET /api/v1/organizations/:organizationId/vybe/inventory-evidence/:evidenceId/content`

For every request:

- Require an authenticated active organization OWNER/ADMIN.
- Verify the evidence row belongs to the requested organization.
- Verify the target resource exists, its provider organization matches, and the evidence row is the active record for that resource/purpose.
- Verify the linked media asset is active, clean, private and of the inventory-evidence purpose.
- Write success/denied access audit records.
- Generate a short-lived Cloudinary private-download URL server-side and stream it through the API with no-store and attachment headers.
- Never return the signed URL or raw Cloudinary identifiers.

## Dependency-ordered implementation DAG

```mermaid
flowchart TD
  A[Expand private media purpose and shared asset validator] --> B[Add VybeInventoryEvidence ledger and legacy migration]
  B --> C[Convert quantity-pool allocation evidence]
  B --> D[Convert stock movement evidence]
  B --> E[Convert accommodation capacity, allocation and adjustment evidence]
  B --> F[Convert time-slot supply evidence]
  C --> G[Add provider-scoped evidence download and read contracts]
  D --> G
  E --> G
  F --> G
  G --> H[Provider inventory workspace UI]
```

Do not build the provider inventory UI ahead of the backend contract. The module branches can be implemented independently after the shared ledger and migration land, then joined by the shared read/download contract.

## Required regression coverage

- Wrong organization, inactive uploader, non-owner/admin uploader, wrong purpose, public media, unscanned/infected asset and missing Cloudinary identity are rejected.
- One media asset cannot be attached twice, including concurrent attempts from different inventory modules.
- Evidence attachment and the domain write are atomic.
- A failed evidence attachment rolls back the stock, accommodation or time-slot mutation.
- Legacy rows migrate to `LEGACY_UNVERIFIED`; raw references are absent from DTOs and never opened.
- Legacy room-capacity evidence does not satisfy new publish readiness.
- Existing allocations, bookings and holds are not silently invalidated by the migration.
- Every download checks organization/resource ownership and writes an access audit.
- No API response contains a Cloudinary signed URL, public ID or legacy reference.
- Existing inventory invariants remain intact: no oversell, no negative stock, no duplicate release, and no cross-organization access.

## Production gates

- ClamAV must be provisioned on the private service network and configured in Render before private evidence uploads are enabled.
- Upload/download rate limits are implemented in PR #87.
- Evidence retention, deletion, legal-hold and applicant/provider withdrawal policy still requires a separate product decision.
- Payments remain out of scope.
