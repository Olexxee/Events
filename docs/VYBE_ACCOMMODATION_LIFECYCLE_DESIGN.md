# Vybe Accommodation Supply Lifecycle Design

**Status:** Design gate for implementation
**Verified against:** `main` at `68aeff4f6b6733e68e2799cffd1c8343111cf5d4`
**Scope:** Property, room-category and allocation lifecycle; optimistic concurrency; inventory commitment safety.
**Out of scope:** Accommodation booking conversion, customer cancellation, Commerce, Payments, room assignment and provider UI.

## Current baseline

- Organization-scoped property, room-category, allocation/per-night and adjustment reads are merged in [PR #98](https://github.com/Olexxee/Events/pull/98).
- Versioned time-slot occurrence updates and hold/occupancy guards are merged in [PR #99](https://github.com/Olexxee/Events/pull/99).
- Accommodation already has `ACTIVE`/`PAUSED` states for properties, room categories and allocations, plus a terminal `RELEASED` allocation state. These states currently lack a consistent provider lifecycle API and optimistic version fields.
- Existing physical-capacity reduction, per-night adjustment and allocation release guards must remain authoritative. New lifecycle code must reuse their locking order and must not bypass their checks.

## Resource state machines

### Property

- `ACTIVE -> PAUSED`: allowed to stop new customer holds across the property's room categories.
- `PAUSED -> ACTIVE`: allowed only after rechecking active organization membership, provider profile, accommodation approval and approved property location.
- No transition to `RELEASED` or deletion is introduced.

Pausing a property does not cancel or mutate existing holds or bookings. Existing unexpired holds retain their original snapshots and expiry. The property remains visible in provider management reads.

### Room category

- `ACTIVE -> PAUSED`: allowed to stop new holds for the category.
- `PAUSED -> ACTIVE`: allowed only if the parent property is active and accommodation approval/location authorization remains valid.
- No deletion or offering reassignment is introduced.

Pausing a category does not release allocation quantities or cancel existing holds/bookings. Existing holds retain their original snapshots and expiry. A paused category cannot receive new allocations or new holds.

### Allocation

- `ACTIVE -> PAUSED`: allowed only when every allocation night has zero committed quantity and zero active, unexpired held quantity after expiry cleanup under the same transaction.
- `PAUSED -> ACTIVE`: allowed only while the parent property and room category are active, the allocation is not past its provider-agreed release cutoff, and the allocation is not released.
- `ACTIVE|PAUSED -> RELEASED`: use the existing release operation, with the existing night-lock, cutoff, hold and commitment safeguards. Release is terminal.
- `RELEASED` cannot be resumed or adjusted.

Allocation pause is deliberately stricter than property/category pause. It removes specific room-night supply; pausing it while a customer hold or committed booking references one of its nights would invalidate an active reservation.

## Optimistic concurrency

Add a positive integer `version` (default 1) to:

- `VybeAccommodationProperty`
- `VybeAccommodationRoomCategory`
- `VybeAccommodationAllocation`

Every provider lifecycle transition must require `expectedVersion`. Under transaction-scoped row locks:

1. Re-authorize the actor as an active OWNER/ADMIN of the resource's organization.
2. Resolve the resource through the provider profile's organization scope.
3. Lock in a consistent order: property, room category, allocation, then affected night locks, then allocation-night rows.
4. Compare `expectedVersion` with the locked row version. Return a conflict on mismatch; do not silently retry or overwrite.
5. Validate the state transition and all applicable holds/commitments/cutoffs.
6. Update status and increment version exactly once.
7. Write audit and outbox records in the same transaction with actor, reason, previous/next status and previous/next version.

A no-op transition should not create an audit event or increment the version; return the current resource state.

Capacity changes must increment the room-category version. Per-night adjustments and allocation release must increment the allocation version. Provider read DTOs must expose the version so clients can submit a current expected version.

## Inventory invariants

- A room-night allocation may never be reduced below `committedQuantity + active unexpired held quantity`.
- Allocation pause and release must expire stale holds inside the transaction before evaluating active holds.
- Hold quantities must be aggregated per allocation-night, not merely per category or allocation.
- Pausing a property/category must not decrement allocated, held or committed quantities.
- Resuming supply must recheck parent status and provider approval; it must not implicitly create or increase inventory.
- Property-local stay dates remain date-only values. Release cutoff checks use the persisted instant plus its original local timestamp and IANA timezone snapshot; never reinterpret historical cutoff strings using the current server timezone.
- No lifecycle transition may rewrite a hold snapshot, booking snapshot, allocation date range, or historical adjustment.

## API contract proposal

Authenticated OWNER/ADMIN provider endpoints:

- `PATCH /vybe/provider/accommodation/properties/:propertyId/status`
- `PATCH /vybe/provider/accommodation/room-categories/:roomCategoryId/status`
- `PATCH /vybe/provider/accommodation/allocations/:allocationId/status`

Request body:

- `organizationId`: UUID, used for explicit organization authorization.
- `status`: `ACTIVE` or `PAUSED` (the release operation remains separate).
- `expectedVersion`: positive integer.
- `reason`: trimmed explanation, 10–1000 characters.

The server derives the organization/resource relationship from persisted rows; it must never trust the body organization ID as a substitute for checking that relationship. Cross-organization resource IDs return not-found. Responses return the resource's safe management DTO and new version. No media storage identifiers, private URLs, hold IDs, customer IDs or booking IDs are returned.

## Required PostgreSQL regression tests

1. Owner and a different active organization ADMIN can pause/resume the same property/category/allocation.
2. Non-member, inactive member, non-OWNER/ADMIN and cross-organization IDs are rejected.
3. Stale expectedVersion conflicts and do not write audit/outbox records.
4. Successful transitions increment version once and write one audit + one outbox event atomically.
5. Repeated same-state request is a no-op with no duplicate audit/outbox event.
6. Pausing property/category leaves active holds and committed quantities unchanged while preventing new holds.
7. Allocation pause is rejected with active unexpired holds or committed quantity on any night.
8. Expired holds are cleaned before allocation pause/release checks.
9. Allocation resume is rejected when parent property/category is paused, cutoff has passed, or allocation is released.
10. Nightly reductions below committed + held quantities remain rejected under concurrent updates.
11. Capacity updates and per-night adjustments advance the relevant version.
12. Existing property-local timezone and half-open date-range behavior remains unchanged.

## Implementation order

1. Add schema version fields, positive-version constraints and migration.
2. Add provider lifecycle service/validators/controllers/routes for property, room category and allocation status.
3. Integrate version increments into capacity changes, per-night adjustments and allocation release.
4. Add the PostgreSQL tests above, prioritizing concurrency, active holds, commitments and cross-admin access.
5. Expose versions in provider read DTOs and update the work queue.
6. Merge only after exact-head CI passes. Do not start accommodation booking conversion or Commerce in this slice.
