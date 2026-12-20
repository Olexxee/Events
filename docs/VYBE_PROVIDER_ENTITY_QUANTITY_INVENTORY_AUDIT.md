# Vybe Quantity Inventory and Stock Operations — Provider Entity Ownership Audit

**Status:** Read-only audit  
**Scope:** Provider Entity support for quantity inventory pools, allocation history, stock movements, stock balances, commercial variant versions, and inventory evidence.  
**Baseline:** `main` after PR #152.

## Executive finding

Provider Entity support is not yet complete for the inventory domain. The shared provider-principal authorization resolver and Entity-owned fulfilment-location / sellable-variant setup are in place, but quantity inventory pools, allocation writes and reads, stock movement writes, movement history, and sellable-variant commercial versioning still contain Organization-specific assumptions.

The database has already been partially prepared for Entity-owned inventory evidence: `VybeInventoryEvidence` has nullable `organizationId` and `providerProfileId` owner columns, and the 2026-12-19 migration adds the provider-profile owner path with an exactly-one-owner check. The runtime evidence helper has not been updated to use that path. This is an application-layer gap, not a reason to add a parallel evidence table.

No production data change or schema change is recommended as part of this audit.

## Current ownership map

| Area | Current state | Entity readiness |
|---|---|---|
| Provider principal authorization | Shared resolver supports Organization and Provider Entity | Ready as common authorization primitive |
| Fulfilment locations and sellable variant setup | PR #152 supports Entity-owned profiles | Implemented |
| Quantity inventory pool creation | Requires Organization ID and Organization OWNER/ADMIN; requires media asset evidence | Not ready |
| Quantity allocation adjustment | Resolves Organization from the offering profile; requires Organization evidence | Not ready |
| Quantity pool and allocation history reads | Organization-scoped query validators and database filters | Not ready |
| Stock movement writes | Calls `requireOrganizationScope` and Organization OWNER/ADMIN; optional evidence is Organization-only | Not ready |
| Stock / movement reads | Remaining APIs are Organization-shaped; must be checked and migrated consistently | Not ready |
| Sellable variant commercial versioning | Requires Organization ID and Organization OWNER/ADMIN | Not ready |
| Customer stock quotes and reservations | Customer-facing flow uses provider-profile relationships and active offering checks, not provider-owner mutation authority | No provider ownership rewrite required by this audit |
| Inventory evidence persistence | Schema supports Organization OR Provider Profile owner; helper only supports Organization | Partially prepared |

## Findings

### 1. Quantity inventory pools and allocations

Relevant code:
- `src/modules/vybe-inventory/vybe-inventory.db.ts`
- `src/modules/vybe-inventory/vybe-inventory.controller.ts`
- `src/modules/vybe-inventory/vybe-inventory.validators.ts`
- `src/modules/vybe-inventory/vybe-inventory-pool-reads.controller.ts`
- `src/modules/vybe-inventory/vybe-inventory-pool-reads.validators.ts`

Observed behavior:
- `createInventoryPool` accepts `organizationId`, checks Organization OWNER/ADMIN, and compares the offering profile's `organizationId` with the request.
- Pool creation requires an evidence media asset and creates an allocation ledger entry.
- `adjustInventoryAllocation` derives an Organization ID from the offering profile and requires Organization OWNER/ADMIN.
- Allocation adjustment also requires an evidence media asset.
- Pool listing and allocation-history listing resolve profiles using `where: { organizationId }` and scope evidence queries by `organizationId`.
- Validators accept Organization IDs only.

Implication:
- Entity-owned offerings cannot use the quantity-pool workflow even though their profile can now own offerings, locations and variants.
- Authorization changes alone are insufficient because evidence creation and evidence reads remain Organization-scoped.

### 2. Stock movement writes

Relevant code:
- `src/modules/vybe-inventory/vybe-stock.db.ts`
- `src/modules/vybe-inventory/vybe-stock.controller.ts`
- `src/modules/vybe-inventory/vybe-stock.validators.ts`

Observed behavior:
- `recordVybeStockMovement` loads the variant and location, derives the Organization through `requireOrganizationScope(providerProfile.organizationId)`, and checks Organization OWNER/ADMIN.
- It validates the offering's trade eligibility and confirms that the variant and location share a provider profile.
- It serializes balance updates with a row lock, applies movement-specific quantity invariants, creates a movement ledger row, and records an audit/outbox event.
- A media asset is optional for a stock movement, but when supplied it is passed to the Organization-only inventory evidence helper.
- The movement row records `actorUserId`; it does not itself carry an Organization ID or Provider Entity ID.

Implication:
- The movement ledger can remain provider-profile-owned through its variant/location relationships. A new owner column on each movement is not indicated by the current model.
- Entity authorization must be resolved from the owning provider profile before the balance mutation.
- Optional evidence must validate against the same provider profile and its Entity-owned media asset.

### 3. Stock reads

Relevant code:
- `listVybeProviderStock` and `listVybeStockMovements` in `vybe-stock.db.ts`
- `vybe-stock.controller.ts` and `vybe-stock-reads.controller.ts`

Observed behavior:
- Some location and variant list paths already accept the shared `VybeStockOwnerInput` and use the Phase A resolver.
- The stock balance and movement history paths retain Organization-shaped input contracts / request paths.
- Reads must use the same provider-profile scope as writes; accepting a caller-supplied profile ID without resolving principal authority would create an IDOR risk.

Implication:
- Migrate read paths with the write paths or explicitly leave them unavailable to Entity owners. Do not expose cross-owner stock balances or movement history.

### 4. Commercial variant versioning is a required dependency

Relevant code:
- `src/modules/vybe-inventory/vybe-commercial.db.ts`

Observed behavior:
- `createVybeSellableVariantVersion` requires `organizationId`, Organization OWNER/ADMIN, and checks the variant's profile Organization.
- Stock quotes and reservations depend on immutable variant price versions.

Implication:
- Entity-owned variants can be created, but their commercial versioning is still blocked by Organization-only checks.
- Entity stock cannot be considered end-to-end sellable until commercial version creation is owner-aware. Preserve immutable versioning and idempotency behavior; do not bypass version checks in quote or reservation code.

### 5. Inventory evidence schema is ahead of its runtime helper

Relevant code:
- `prisma/schema.prisma` — `VybeInventoryEvidence`, `MediaAsset`
- `src/modules/vybe-inventory/vybe-inventory-evidence.db.ts`
- `src/modules/media/media.db.ts`
- `prisma/migrations/20261204093000_vybe_inventory_evidence_ledger/migration.sql`
- `prisma/migrations/20261219100000_vybe_verification_materials_provider_scope/migration.sql`

Observed schema:
- `VybeInventoryEvidence` has nullable `organizationId` and `providerProfileId`.
- The latest migration adds `provider_profile_id`, makes `organization_id` nullable, and enforces exactly one evidence owner: Organization XOR Provider Profile.
- `MediaAsset` supports Organization-owned and Provider Entity-owned assets, with an exactly-one-owner database check.
- Provider Entity-owned media is associated with the Entity, while the inventory evidence ledger's Entity path is intentionally represented by `providerProfileId`.

Observed runtime gap:
- `createVybeInventoryEvidence` requires `organizationId` and calls `assertPrivateEvidenceAssets`.
- `assertPrivateEvidenceAssets` validates Organization ownership and active Organization OWNER/ADMIN uploader membership. It does not validate Provider Entity ownership, Provider Entity authority, or profile-to-Entity correspondence.
- Evidence reads in allocation history filter only by `organizationId`.

Implication:
- The existing schema should be reused. Do not add another evidence table or add a redundant `providerEntityId` column to the evidence ledger.
- Introduce a provider-profile-aware evidence validation path. It must verify:
  1. The provider profile has exactly one owner.
  2. The caller is authorized for that owner and the owner is active.
  3. The media asset belongs to the same owner (Organization or the profile's Provider Entity).
  4. The asset is uploaded, active, clean, and has the expected purpose / resource type / access scope.
  5. The uploader is permitted for the owning principal.
  6. The asset has not already been attached to another evidence record.
  7. The evidence row is written with exactly one owner column, using `providerProfileId` for Entity-owned evidence.
- Existing Organization behavior and its authorization/error semantics must remain intact.
- The current internal helper name `assertPrivateEvidenceAssets` is not suitable for new product copy. User-facing copy should describe collecting and attaching pictures or files used by the platform, not use the phrase “private evidence”.

### 6. Database integrity and audit trail

Observed model structure:
- Inventory pools are owned through their offering.
- Allocations are owned through their pool and record the acting user.
- Stock balances are owned through variant and fulfilment-location relationships.
- Stock movements reference the balance, variant and location and record the acting user.
- Inventory evidence uses a polymorphic `resourceType` / `resourceId` pair.

Implication:
- Keep ownership rooted in `VybeProviderProfile`; do not duplicate Organization / Provider Entity owner IDs across every inventory row unless a specific integrity gap proves it necessary.
- Keep allocation and movement ledgers append-oriented. Adjustments should create new ledger entries, not rewrite historical records.
- Preserve row locking, balance invariants, idempotency keys, audit logs and outbox events.
- The polymorphic evidence `resourceId` does not itself provide a typed foreign key to every resource. Service-level checks must verify that the target resource belongs to the same provider profile before evidence is created or returned.

## Recommended implementation sequence

### B2.1 — Evidence ownership adapter
- Extend the evidence helper to accept an authorized provider-profile principal rather than an Organization-only identifier.
- Add explicit Organization / Provider Entity owner resolution using the Phase A shared resolver.
- Validate media ownership against the resolved owner and validate the uploader against the same owner.
- Write evidence using exactly one of `organizationId` or `providerProfileId`.
- Add tests for Organization compatibility, Entity-owned media, wrong-owner media, unrelated uploader, suspended Entity, duplicate attachment, and cross-profile resource IDs.

### B2.2 — Quantity pool and allocation APIs
- Migrate create, adjust, pool list and allocation-history list to the shared owner input.
- Scope every pool and allocation query through the authorized provider profile.
- Preserve required evidence on pool creation and allocation adjustment.
- Preserve allocation-under-commitment and active-hold invariants, pool row locking, audit logs and outbox events.
- Keep the legacy Organization request contract working.

### B2.3 — Stock movement and stock reads
- Migrate movement writes and provider stock / movement reads to provider-profile authority.
- Keep variant, location and balance ownership checks tied to one profile.
- Preserve all movement-specific balance invariants, locking, idempotency and event behavior.
- Allow optional evidence only after B2.1 is complete.

### B2.4 — Commercial variant versioning
- Migrate commercial version creation to the shared provider-principal resolver.
- Preserve immutable version history, request hashing, idempotency and active variant / offering checks.
- Add end-to-end tests proving an Entity-owned variant can be priced, quoted and reserved without granting authority to an unrelated user.

## Explicit exclusions

- No new inventory or evidence tables.
- No production backfill or ownership reassignment.
- No rewrite of `VybeBooking.providerOrganizationId` or booking provenance.
- No subscription, billing, staffing or entitlement changes.
- No weakening of evidence validation, approval requirements, stock invariants or customer reservation behavior.
- No broad conversion of accommodation or time-slot inventory in this slice.

## Acceptance criteria for implementation

1. Organization owners/admins retain existing behavior; Organization members remain denied.
2. Individual Provider Entity owners and authorized business representatives can operate only their own profile.
3. Suspended / closed / otherwise disallowed Entity states remain denied.
4. A Provider Entity cannot use another Entity's or Organization's media asset.
5. Evidence and inventory reads are constrained to the authorized provider profile.
6. Concurrent allocation and movement requests cannot violate held, committed, quarantined or on-hand quantity invariants.
7. Idempotent retries return the original result and conflicting reuse is rejected.
8. Audit and outbox records are created atomically with each successful mutation.
9. GitHub Actions passes on the exact PR head SHA before merge.
