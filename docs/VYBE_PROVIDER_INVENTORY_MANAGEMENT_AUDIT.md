# Vybe Provider Inventory Management Audit

**Status:** Audit updated after private evidence implementation and provider stock lifecycle controls; provider-side inventory management remains incomplete  
**Verified:** 2026-12-04  
**Scope:** Provider configuration and lifecycle for quantity pools, scheduled occurrences/resources and accommodation supply

## Executive finding

The backend has customer-facing availability reads and provider-side inventory creation/adjustment writes, but it does not yet provide a complete organization-scoped management experience. The frontend must not present inventory as fully manageable or enable publish solely because a provider approval and category activation are active.

The provider application private evidence backend is now implemented in [PR #85](https://github.com/Olexxee/Events/pull/85). Production uploads remain gated on private-network ClamAV provisioning/configuration, rate limits and retention policy. Inventory-operation evidence still uses free-form references. The full resource-by-resource migration and typed evidence-ledger design are documented in [docs/VYBE_INVENTORY_EVIDENCE_MIGRATION_DESIGN.md](VYBE_INVENTORY_EVIDENCE_MIGRATION_DESIGN.md); implement it before exposing evidence-dependent stock mutations in the UI. Food/beverage location and variant pause/resume APIs are available; the full provider inventory UI and category-specific publish readiness remain gated.

## Existing provider write operations

### Quantity pools

- POST /api/v1/vybe/inventory/pools
- PATCH /api/v1/vybe/inventory/pools/:poolId/allocation

Creation and allocation adjustment require a reason and evidenceReference. Organization-scoped reads for food/beverage locations, variants, balances and stock movement history are now available through backend PR #82. The legacy quantity-pool configuration and allocation history still lack a dedicated organization-scoped management read. The public offering availability endpoint is not a provider management DTO.

### Scheduled occurrences and exclusive resources

- POST /api/v1/vybe/time-slots/occurrences
- POST /api/v1/vybe/time-slots/resource-groups
- POST /api/v1/vybe/time-slots/resources
- POST /api/v1/vybe/time-slots/resource-groups/:groupId/members

Occurrence/resource creation requires supply evidence references. The backend has public occurrence discovery and availability reads, but no provider-managed list/detail reads for occurrences, resource groups or resources. There are no corresponding update/cancel/deactivate routes for existing occurrences or resources. Repeated submissions could create duplicate schedule/resource records without a management lifecycle.

### Accommodation supply

- POST /api/v1/vybe/accommodation/properties
- GET /api/v1/vybe/accommodation/properties/mine
- POST /api/v1/vybe/accommodation/properties/:propertyId/room-categories
- PATCH /api/v1/vybe/accommodation/room-categories/:roomCategoryId/capacity
- POST /api/v1/vybe/accommodation/room-categories/:roomCategoryId/allocations
- PATCH /api/v1/vybe/accommodation/allocation-nights/:allocationNightId/adjustments
- POST /api/v1/vybe/accommodation/allocations/:allocationId/release

The properties/mine read is creator/user-scoped, not organization-scoped. Public offering room-category discovery and room-night availability are read-only customer contracts. There is no complete organization-scoped read for managed properties, room categories, allocation batches or per-night allocation state.

## Evidence boundary

Inventory writes require evidence references or agreements:

- quantity pool create/adjust: reason and evidenceReference;
- time-slot occurrence/resource configuration: supplyEvidenceReference (and related reason fields where defined);
- accommodation property/room-category/allocation: physical capacity, agreement and allocation evidence references.

Provider application evidence no longer accepts arbitrary storageReference strings. It is bound to verified private media assets, and the review queue does not return legacy references or Cloudinary identifiers. The private upload, ClamAV fail-closed scan, organization ownership checks, API-proxied applicant/reviewer downloads and access audit are implemented in [PR #85](https://github.com/Olexxee/Events/pull/85), as specified in [docs/VYBE_PRIVATE_EVIDENCE_DESIGN.md](VYBE_PRIVATE_EVIDENCE_DESIGN.md). Production enablement still requires ClamAV private-network provisioning, rate limits and retention policy. Inventory-operation evidence remains a separate migration: its existing free-form references must be replaced with explicit private media relations before evidence-dependent inventory writes are exposed in the provider UI.

## Publication readiness gap

The offering publish service currently verifies:

- active organization OWNER/ADMIN authority;
- active provider approval covering the offering's category and location;
- active platform category activation.

It does not verify that required category inventory/supply is configured.

Public catalogue behavior differs by category:

- Accommodation offerings are hidden unless an active room category/property and future positive room-night allocations exist.
- Other published categories can be returned by the public catalogue without a configured quantity pool or scheduled occurrence. They may therefore appear as published listings with no usable availability.

Do not expose a provider-facing Publish action until an offering readiness check confirms the category's required supply configuration. Do not treat PUBLISHED as equivalent to BOOKABLE.

## Event association boundary

The offering content schema stores PROVIDER_WIDE, EVENT_SPECIFIC and EVENT_ASSOCIATED values. Public catalogue discovery currently does not filter by event association or event ID, and the product semantics of EVENT_SPECIFIC versus EVENT_ASSOCIATED are not documented.

For the first content editor slice:

- use PROVIDER_WIDE only;
- do not expose the other association modes;
- define discovery, visibility and event ownership rules before enabling event-linked modes.

## Recommended API and implementation sequence

1. **Complete private evidence production readiness.** Backend implementation is merged in [PR #85](https://github.com/Olexxee/Events/pull/85). Provision ClamAV on the private network, configure production environment variables, add upload/download rate limits and approve retention/deletion policy. Then migrate inventory-operation evidence references separately.
2. **Add organization-scoped inventory reads.** Food/beverage locations, variants, balances and stock movement history are implemented in backend PR #82. Remaining reads include legacy quantity-pool state/history, time-slot occurrence/resource groups/resources, and accommodation property/room-category/allocation/per-night state. Never return private evidence storage references to ordinary provider workspace responses.
3. **Add lifecycle operations.** Food/beverage locations and variants now support audited, version-checked pause/resume controls in backend [PR #83](https://github.com/Olexxee/Events/pull/83). Remaining lifecycle work includes safe time-slot occurrence/resource update/cancel/deactivate semantics, auditable legacy allocation history, and accommodation supply update/release views.
4. **Add an offering readiness endpoint/service.** It must validate category activation, provider approval/location and required inventory before publish. The publish transaction must re-check readiness to avoid stale frontend decisions.
5. **Build the category-specific inventory manager.** Only expose controls supported by the read/write lifecycle.
6. **Enable publication only after readiness passes.** A published listing must have a clear, truthful availability state.

## Safe frontend scope now

The frontend may proceed with:

- category-specific offering content drafts;
- approved-location selection;
- draft resume/edit using the organization-scoped managed offering reads;
- server-managed Vybe media upload and draft-version attachments.

The frontend must keep publish and inventory setup controls hidden until the preceding backend contracts are delivered. Customer booking and checkout remain separate Commerce/Payments work.
