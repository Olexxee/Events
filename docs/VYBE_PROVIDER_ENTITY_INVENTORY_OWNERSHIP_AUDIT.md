# Vybe Provider Entity — Inventory Ownership Audit

**Status:** Architecture audit complete; implementation not authorized by this document  
**Baseline:** `main` after Provider Entity offering workspace PR #148  
**Purpose:** Define the inventory and supply-readiness work required before Provider Entity offerings can be published or accept bookings.

## Executive finding

The existing inventory domain is largely anchored to `VybeProviderProfile` and its `providerProfileId`. This is a useful shared resource boundary: offerings, fulfilment locations, sellable variants, accommodation properties, and time-slot resources can be associated with either an Organization-backed profile or a Provider Entity-backed profile.

However, the service and evidence layers still assume Organization ownership. Several write paths require `organizationId`, check Organization OWNER/ADMIN membership, and query profiles through `organizationId`. The inventory evidence model requires `organizationId`. Booking records also require `providerOrganizationId`.

Therefore, Provider Entity support cannot be completed by merely adding an entity ID to inventory rows or by bypassing Organization authorization. The system needs a consistent provider-principal authorization boundary and a deliberate evidence/booking provenance design.

## Current schema map

| Domain | Current ownership anchor | Observation |
|---|---|---|
| Provider profile | Nullable unique `organizationId` and nullable unique `providerEntityId` | Shared profile abstraction already exists. Confirm database-level XOR/owner constraints in migrations before changing it. |
| Offering | `providerProfileId` | Entity offerings can use the same profile root. |
| Quantity inventory pool, allocation, hold | Pool → offering → provider profile | No direct Organization foreign key on these records. |
| Sellable variant and variant version | Variant → offering → provider profile | Provider ownership is inherited through offering. |
| Fulfilment location | `providerProfileId` | Shared provider scope is already represented. |
| Stock balance, movement, quote, reservation | Variant and/or location references | Cross-resource consistency is partly checked in services; inspect and strengthen DB constraints where needed. |
| Accommodation property and room category | `providerProfileId`; room category also composite-links property and offering to the same profile | Stronger same-provider relational integrity already exists here. |
| Accommodation allocation, night, hold and adjustments | Room category and allocation-night chain | Ownership is inherited through the category. |
| Time-slot resources and groups | `providerProfileId`; occurrences and holds descend from offering/group | Shared profile ownership is available, but all management authorization paths need review. |
| Inventory evidence | Required `organizationId` | Organization-only design blocks entity-owned inventory evidence. |
| Booking | Required `providerProfileId` and required `providerOrganizationId` | Legacy organization provenance remains embedded in booking records. Do not rewrite in this phase. |
| Media assets | Nullable `organizationId` and nullable `providerEntityId` | Entity-owned assets are representable. |
| Media attachment | Asset + offering version + optional Organization; no Provider Entity/profile ownership key | Does not yet enforce that an entity-owned asset belongs to the same provider as the offering version. |

## Confirmed service-layer constraints

### Quantity inventory and stock

- `createInventoryPool` requires Organization OWNER/ADMIN authority and compares the offering profile's `organizationId` with the supplied Organization.
- Allocation adjustments resolve Organization ownership from the offering's profile and require Organization authority.
- Fulfilment location creation finds the profile by `organizationId`, checks the Organization is active, and evaluates approval locations.
- Sellable variant creation and commercial versioning require Organization OWNER/ADMIN authority and compare the profile's `organizationId`.
- Stock movements derive the Organization from the offering profile and require Organization authority. They do correctly require the variant and location to share the same `providerProfileId`.
- Stock listings and location/variant status operations are Organization-scoped.

### Accommodation

- Provider authorization currently requires an active Organization, Organization OWNER/ADMIN membership, and an Organization-backed provider profile.
- Property and room-category operations use the profile ID as the underlying resource boundary.
- Room categories use composite relations to ensure the property and offering share the same provider profile.
- Accommodation capacity and allocation evidence is recorded through the Organization-only inventory evidence helper.
- Allocation, adjustment, and release paths derive Organization ownership from the profile and call the same Organization-only authority helper.

### Supply readiness and publishing

- Managed supply readiness requires Organization OWNER/ADMIN authority and queries offerings only where the profile's `organizationId` matches.
- Readiness itself evaluates category-specific supply primitives (quantity pools, future capacity, exclusive resources, and accommodation supply).
- The readiness calculation can potentially remain provider-profile based. Its management authorization and scope lookup must become owner-neutral before Entity offerings can use it.
- The current Entity offering workspace intentionally does not expose publishing. Preserve that boundary until every required supply path is entity-safe.

### Evidence and media

- `VybeInventoryEvidence` has a required Organization foreign key.
- `createVybeInventoryEvidence` calls the Organization-scoped media assertion and supersedes evidence within an Organization/resource/purpose scope.
- Entity-owned media assets are supported in `MediaAsset`, but `MediaAttachment` has no entity/profile key or composite owner constraint tying an asset to an offering version's provider.

## Architectural decisions for the next implementation phase

1. **Keep one shared provider resource root.** Continue using `VybeProviderProfile` as the common anchor for offerings, inventory, locations, accommodation and time-slot resources. Do not fork separate Organization and Provider Entity inventory tables.
2. **Introduce an explicit provider principal.** Management APIs should resolve an authorized provider principal to one profile ID. The principal must distinguish Organization ownership from Provider Entity ownership; never infer one from a nullable field or accept both.
3. **Centralize authorization.** Replace scattered Organization-only checks with a shared provider-profile authority resolver. Organization-backed profiles retain OWNER/ADMIN rules. Entity-backed profiles use the approved individual-owner/business-representative controller rules. No implicit team membership is introduced.
4. **Preserve lifecycle and approval checks.** Require an active Organization or ACTIVE Provider Entity, active category approval, unexpired approval, and an approved location for both ownership types.
5. **Make inventory evidence provider-scoped.** Design evidence ownership around the provider profile (or an equivalent explicit principal), including media ownership validation and evidence supersession scope. Keep legacy Organization evidence readable and auditable; do not bulk-reassign existing evidence.
6. **Enforce resource consistency in the database.** Add composite keys/foreign keys where a row can otherwise combine a variant, offering, location, balance, quote or reservation from different provider profiles. Service checks remain necessary but are not a substitute for relational integrity.
7. **Keep booking provenance separate.** Retain `VybeBooking.providerOrganizationId` for existing bookings. Before entity-owned bookings are enabled, define new booking provenance, cancellation/status authorization, snapshots, commerce order linkage, reporting and support access. Do not silently map an Entity to an Organization.
8. **Keep event engagement separate.** Event-scoped provider work still requires the bilateral Organizer–Provider service engagement; inventory ownership alone must not grant event access.
9. **Keep subscriptions/billing out of this migration.** Entitlements will later consume provider-level capabilities and shared allowances, but must not be coupled to the first inventory ownership migration.

## Proposed delivery sequence

### Phase A — provider principal and authorization contract
- Define the discriminated principal input and resolver output.
- Define controller rules for Organization, individual Entity and business Entity.
- Add unit/integration tests for cross-owner access denial, inactive owners, non-controller representatives, and owner-type ambiguity.
- Do not change inventory schema yet.

### Phase B — inventory and fulfilment ownership
- Migrate management operations for quantity pools, allocations, variants, variant versions, locations, stock movements, quotes and reservations to the shared principal contract.
- Keep customer hold/reservation creation customer-facing; ensure it resolves ownership through the offering/profile and cannot cross provider boundaries.
- Add database constraints for same-profile variant/location/balance/quote/reservation consistency where missing.
- Preserve Organization behavior and data.

### Phase C — accommodation and time-slot ownership
- Migrate property, room-category, allocation, capacity, resource, group and lifecycle management to the same principal contract.
- Replace Organization-only evidence dependencies in accommodation flows.
- Retain existing concurrency locks, idempotency semantics, allocation-night constraints and capacity safeguards.

### Phase D — evidence and media integrity
- Introduce provider-profile ownership for inventory evidence with a backward-compatible legacy Organization path.
- Enforce that media assets attached to Entity-owned offerings belong to the same Provider Entity/profile through database constraints.
- Keep upload, scan, moderation and publication lifecycle checks intact.

### Phase E — readiness and publication gate
- Make managed readiness owner-neutral while retaining provider-profile scoped calculations.
- Add end-to-end tests for each category's readiness blockers under both owner types.
- Enable Entity offering publication only after all required inventory, evidence, location, approval and media checks pass.

### Phase F — booking provenance (separate design gate)
- Reconcile current booking creation, cancellation, status history, customer support, commerce order orchestration and historical Organization references.
- Produce a migration and dual-read/write strategy before any schema change or production backfill.
- Obtain explicit approval before changing booking provenance or existing records.

## Required verification matrix

| Scenario | Expected result |
|---|---|
| Organization OWNER/ADMIN manages its Organization-backed provider profile | Allowed, subject to lifecycle/approval/location rules |
| Organization MEMBER manages inventory | Denied |
| Individual Entity controller manages its active Entity-backed profile | Allowed, subject to lifecycle/approval/location rules |
| Business Entity representative manages its active Entity-backed profile | Allowed only under the explicit representative policy |
| Unrelated user or another Entity's controller substitutes a resource ID | Denied without leaking resource existence |
| Suspended/closed Entity or suspended Organization attempts management writes | Denied |
| Variant and fulfilment location belong to different profiles | Denied by service and database integrity |
| Entity-owned evidence references an Organization-owned asset or another Entity's asset | Denied |
| Existing Organization inventory/evidence/booking records are read | Unchanged behavior |
| Entity offering lacks category-specific supply | Readiness reports blockers; publishing remains denied |

## Migration and rollout guardrails

- Start with read-only reconciliation of current provider profiles, offerings, inventory, stock, accommodation, time-slot resources, evidence, bookings and media ownership.
- Record counts and orphan/cross-owner anomalies before proposing schema changes.
- Do not backfill Entity ownership based on a nullable profile field without verifying the profile's authoritative owner.
- Do not rewrite booking Organization provenance, migrate stock balances, reassign evidence, or alter production data in the authorization phase.
- Prefer additive, reversible schema changes and dual-compatible reads where needed.
- Deploy schema compatibility before enabling Entity management routes.
- Keep Organization routes operational throughout the rollout.
- Require successful CI on the exact candidate commit before merge; do not treat an earlier failed run as evidence of a later successful test.

## Exit criteria

Provider Entity inventory work is ready for publication only when:
- Every provider-management operation resolves and authorizes the same explicit provider principal.
- Every inventory and fulfilment resource is constrained to one provider profile.
- Evidence and media ownership are enforceable, including at the database boundary.
- Category approval, location approval and owner lifecycle checks are consistent.
- Organization regression tests and Entity authorization tests pass on the exact PR head.
- Supply-readiness tests pass for each category and both owner types.
- Booking provenance remains unchanged until its separate design gate is approved.
