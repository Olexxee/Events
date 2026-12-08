# Vybe Provider Inventory Lifecycle Audit

**Status:** Audit complete; implementation not yet started  
**Verified:** 2026-12-04 against `main` at merge commit `feee189ab9cef93af4ee9f16255aea3b3f5ee40f`  
**Scope:** Organization-scoped inventory reads, supply lifecycle, audit history and readiness boundaries  
**Out of scope:** Provider inventory UI, customer checkout, Commerce saga, accommodation booking conversion and Payments

## Executive finding

The private evidence migration is complete across stock movements, quantity-pool allocations, accommodation supply and time-slot supply. Main-branch CI passed after PR #93.

The provider inventory backend is still incomplete. Existing writes and customer availability reads must not be mistaken for an organization-scoped provider management contract. The next implementation should be read-first, then add narrowly defined lifecycle commands that preserve existing holds, commitments and bookings.

**Do not begin the provider inventory UI or enable category publication based on the current APIs.** The current surface cannot reliably show the full supply state or safely manage every supply type.

## Verified gaps

### 1. Quantity-pool inventory

Existing:

- Create pool and adjust allocation.
- Public/customer availability read.
- Organization-scoped food/beverage location, variant, stock balance and movement reads.
- Pause/resume controls for locations and sellable variants.

Missing:

- Organization-scoped pool configuration list/detail.
- Pool allocation history with evidence metadata/status (never raw storage references).
- A stable provider view that joins offering identity, pool status, allocated/held/committed/available quantities and recent allocation adjustments.

Risks:

- Providers cannot inspect the complete quantity-pool state from one authorized management contract.
- Adjustment history exists in append-only rows but is not exposed as a provider-scoped read.

### 2. Time-slot supply

Existing:

- Provider-authorized create operations for occurrences, resource groups, resources and group memberships.
- Public occurrence discovery and availability.
- Capacity and exclusive-resource holds, shared occupancy protection and booking conversion support for the supported source types.
- New supply writes attach private evidence through the shared inventory evidence ledger.

Missing:

- Organization-scoped list/detail reads for occurrences, groups, resources and memberships.
- Update/deactivate/cancel lifecycle operations.
- Expected-version protection for mutable provider configuration.
- Safe rules for changes when future holds, active holds, committed occupancy or confirmed bookings exist.

Risks:

- Duplicate schedule/resource records cannot be managed cleanly.
- Providers cannot inspect or reconcile their future supply.
- A naive update/deactivation can invalidate customer commitments or break resource-group membership semantics.

Design constraints:

- Never move or shorten a held/committed occurrence interval in a way that violates existing occupancy.
- Do not deactivate a resource or remove group membership while active holds/committed occupancy depend on it.
- Cancellation of an occurrence with confirmed bookings must be a separate provider-cancellation workflow, not a supply edit.
- Keep immutable offering-version snapshots and the occurrence timezone/blocked interval semantics intact.

### 3. Accommodation supply

Existing:

- Property, room-category, allocation, per-night adjustment and release writes.
- Customer-facing room-category discovery, nightly availability and multi-night holds.
- Room-night allocation and hold guards.
- Verified private evidence attachment for new capacity/allocation/adjustment operations.

Missing:

- Organization-scoped property reads; current `GET /api/v1/vybe/accommodation/properties/mine` is user/creator scoped.
- Organization-scoped room-category reads.
- Allocation batch and per-night supply reads.
- Adjustment history reads with actor, reason, quantity delta and evidence status.
- Complete lifecycle/status management for properties and room categories.

Risks:

- Another active organization OWNER/ADMIN cannot reliably manage supply created by a different administrator.
- The current read surface does not provide enough information to reconcile allocated, committed and held room-night supply.
- Adjustment history is stored append-only but unavailable through a scoped management contract.

Design constraints:

- Preserve property-local date and timezone semantics.
- Never reduce a night's allocation below committed quantity plus active unexpired holds.
- Releasing an allocation must remain guarded by its release cutoff and active commitments.
- Do not infer room assignment or create accommodation booking conversion as part of this phase.

### 4. Evidence and audit boundary

The shared ledger is now used by all four evidence-bearing supply domains. Provider read DTOs must expose only safe evidence metadata (evidence ID, purpose, status, created timestamp and uploader where authorized). They must not expose legacy references, Cloudinary identifiers, private URLs or signed URLs.

Evidence access/download remains a separate OWNER/ADMIN-gated route and must verify organization ownership and resource existence at request time.

Historical time-slot raw references remain in historical audit/outbox metadata by design; no synthetic ledger backfill was created. They must not be projected into provider DTOs.

### 5. Publish readiness

Offering publication still does not consistently prove that category-specific supply is configured and usable. `PUBLISHED` is not equivalent to `BOOKABLE`.

A readiness contract must be category-specific, read-only for preview, and rechecked inside the publish transaction. It must distinguish:

- provider/category/location approval;
- required supply configuration;
- current usable availability;
- operational restrictions (paused/inactive supply and time windows).

Do not add a generic boolean that treats quantity pools, time-slot resources and room-night allocations as interchangeable.

## Recommended implementation topology

```text
A. Organization-scoped read contracts
   ├─ Quantity pool + allocation history
   ├─ Time-slot occurrences/groups/resources/memberships
   └─ Accommodation properties/categories/allocations/nights/adjustments
                    |
                    v
B. DTO privacy + organization-isolation regression tests
                    |
                    v
C. Versioned lifecycle commands
   ├─ Time-slot update/deactivate with hold/occupancy guards
   └─ Accommodation status/release/update with nightly commitment guards
                    |
                    v
D. Category-specific publish-readiness service
                    |
                    v
E. Provider inventory workspace UI
                    |
                    v
F. Commerce integration and trusted fulfilment
```

Keep the first implementation PR limited to read contracts and tests. Do not combine reads, destructive lifecycle changes, publish readiness and UI in one change. The lifecycle PR should follow only after the read DTOs reveal the actual persisted invariants.

## First implementation slice

Deliver organization-scoped, cursor-paginated reads for:

1. Quantity-pool configuration and append-only allocation history.
2. Time-slot occurrences, resource groups, resources and group memberships.
3. Accommodation properties, room categories, allocation batches, per-night allocations and adjustment history.

All routes must:

- require an authenticated active organization OWNER or ADMIN;
- scope through the provider profile's organization ID, not creator user ID;
- return not-found for cross-organization resource IDs;
- validate cursor ownership and active filters;
- use stable deterministic ordering;
- omit private evidence storage references and internal hold/customer identifiers;
- include lifecycle/status and safe aggregate quantities needed by a provider to manage supply.

Add PostgreSQL integration tests for cross-organization denial, cursor tampering, pagination boundaries, no evidence leakage, and aggregate consistency. No schema migration should be needed unless the review identifies a concrete index gap.

## Acceptance gates

- Main CI passes on the exact merge commit.
- Every new provider read is organization-scoped at the database query boundary.
- No provider DTO leaks private media data, customer PII, idempotency keys or internal booking identifiers.
- Cursor pagination is stable and rejects out-of-scope cursors.
- Aggregate quantities reconcile with the underlying holds, commitments and allocation records.
- Existing customer availability/hold/booking behavior remains unchanged.
- No payment or wallet work is introduced.
