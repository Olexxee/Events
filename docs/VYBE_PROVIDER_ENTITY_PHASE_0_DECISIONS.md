# Vybe Provider Entity — Phase 0 Decision Record

**Status:** Accepted policy baseline for implementation planning  
**Branch:** `docs/vybe-provider-entity-phase-0-decisions`  
**Scope:** Close ownership-policy ambiguity and define the safe first operational cutover.  
**Non-goal:** This document does not authorize a production migration, ownership backfill, route removal, or booking/payment implementation.

## 1. Current implementation facts verified on `main`

The following are code/schema facts, not assumptions:

1. `VybeProviderEntity` exists with `INDIVIDUAL` and `BUSINESS` ownership types and lifecycle states `DRAFT`, `SUBMITTED`, `ACTIVE`, `SUSPENDED`, and `CLOSED`.
2. An individual entity has one individual owner. A business entity has one accountable representative, a required legal name and jurisdiction, and an optional registration identifier.
3. PostgreSQL enforces at most one non-closed individual-owned Provider Entity per user. A user may represent multiple business Provider Entities; there is no current uniqueness constraint limiting that relationship.
4. Provider Entity creation starts in `DRAFT`. The first application submission advances the entity to `SUBMITTED`.
5. Entity applications support one to three distinct categories in one group, entity-scoped authorization, category-level review and an open-application uniqueness constraint.
6. Provider portfolio media is Provider Entity-owned, uses a composite foreign key to ensure the MediaAsset belongs to the same entity, and separates upload, moderation and publication.
7. Provider Entity routes currently cover entity draft management, applications and portfolio. The legacy Organization provider routes remain present.
8. `VybeProviderProfile` and `VybeProviderApplication` currently support exactly one owner root: either Organization or Provider Entity. The transition is additive; the legacy Organization columns remain.
9. The existing provider workspace read contracts for offerings and stock are Organization-scoped. The existing provider operations implementation still contains Organization-membership authorization.
10. `VybeBooking` still requires `providerOrganizationId`. That field must not be dropped or repurposed until its historical, service-context and transaction semantics are reconciled.
11. The existing ownership expansion migration adds nullable Provider Entity links and exact-one-owner checks; it does not itself prove that legacy provider rows have been backfilled to Provider Entities.

## 2. Proposed policy decisions

These accepted decisions preserve the current schema direction, avoid duplicate login accounts and keep authority explicit.

### D1. Individual Provider Entity cardinality

**Accepted:** One user may have at most one non-closed individual-owned Provider Entity at a time. A closed entity remains as historical provenance. A new individual entity may be created only after explicit closure of the previous one.

**Reason:** This matches the existing partial unique index and avoids accidental duplicate individual provider identities. It does not prevent the same user from representing one or more separate business entities.

### D2. Business representation cardinality

**Proposed:** One user may be the accountable representative for multiple business-owned Provider Entities. Each business entity has exactly one active accountable representative at a time.

**Reason:** A representative may legitimately operate multiple registered businesses. Authority remains entity-specific; representing one business never grants access to another business unless a separate explicit relationship is added.

**Constraint:** No implicit multi-user team access in this phase. Representative replacement must be an audited, versioned, explicit transition.

### D3. Duplicate business detection

**Proposed:** Do not enforce a global unique constraint on registration identifiers in this phase. Normalize jurisdiction and registration identifiers first; use duplicate candidates to route applications to platform review. A possible duplicate must not automatically merge entities or transfer control.

**Reason:** Registration-number formats and availability differ by jurisdiction. A premature global uniqueness rule risks blocking legitimate businesses or creating unsafe identity collisions.

### D4. Business information requirements

**Proposed minimum:** Legal business name and jurisdiction are required for a business-owned entity. Registration identifier remains optional at the schema level until category/jurisdiction policy establishes when it is mandatory. Do not collect personal identity documents by default.

**Reason:** The current database constraint already requires legal name and jurisdiction but does not require a registration identifier. Category-specific evidence can be requested during review with a reason.

### D5. Entity creation timing

**Decision:** Create the Provider Entity as `DRAFT` before the first application. Keep onboarding resumable. Submission of one or more category applications advances the entity to `SUBMITTED`.

**Reason:** This is already implemented and avoids partially created applications without a durable owner root.

### D6. Lifecycle and category approval

**Accepted lifecycle contract:**

- `DRAFT` → `SUBMITTED`: first category application is submitted.
- `SUBMITTED` → `ACTIVE`: at least one category approval becomes active.
- `SUBMITTED` remains `SUBMITTED` when applications are rejected or require more information; the entity may submit a permitted resubmission.
- `ACTIVE` remains `ACTIVE` while at least one category remains approved and usable.
- `ACTIVE` or `SUBMITTED` → `SUSPENDED`: platform action with reason and audit record. Suspension blocks new provider operations; it must not erase or silently cancel existing holds, bookings or commitments.
- `SUSPENDED` → `ACTIVE`: explicit reinstatement after platform review and category/operational checks.
- Any non-closed state → `CLOSED`: explicit owner/controller request or platform closure with reason. Closure is terminal for that entity; historical records remain.

**Important:** Entity status and per-category approval status are separate gates. An active entity is not automatically approved for every category. A category suspension/revocation must not silently suspend unrelated approved categories unless the platform explicitly applies an entity-wide suspension.

### D7. Event-associated service relationship

**Proposed:** A Provider Entity remains independently owned. An event/Organization relationship is represented by a separate service engagement, not by changing provider ownership or making the provider a member of the Organizer Organization.

- Standalone marketplace offerings do not require an event engagement.
- An offering explicitly associated with an event requires an engagement referencing the Provider Entity, Organizer Organization, event and agreed service scope.
- Both sides must accept the engagement before event-associated fulfilment can be treated as authorized.
- The engagement records scope, dates, commercial terms/version, status, acceptance actors and audit history.
- The engagement is not a substitute for category approval, provider subscription entitlement or customer booking.

### D8. Legacy Organization compatibility

**Accepted migration policy:**

1. Keep Organization-owned provider records and routes operational during the expand/backfill/cutover period.
2. New independent Provider Entity onboarding uses Provider Entity routes only.
3. Do not silently convert an Organization into a Provider Entity or infer an individual/business owner from Organization membership.
4. Backfill only when a deterministic, verified controller/ownership mapping exists. Ambiguous records are quarantined for reconciliation, not guessed.
5. Keep legacy Organization adapters read/write only where explicitly required for existing records; record their use and define removal criteria.
6. Remove Organization ownership columns and authorization fallbacks only after all active records are reconciled, all dependent resource paths are migrated, and regression tests prove historical booking and inventory integrity.

## 3. Required technical invariants

- A human User remains one login identity across Organizer and Provider workspaces.
- Workspace selection never grants domain authority.
- An Organizer role or Organization membership never grants Provider Entity authority.
- Provider Entity authority is resolved only from the entity's accountable controller in this phase.
- Every provider-owned resource must resolve to exactly one Provider Entity through a verified ownership path.
- Cross-entity resource identifiers return not-found or access-denied without disclosing another entity's data.
- Existing Organization-owned records remain accessible only through their existing Organization authority checks until safely migrated.
- Provider Entity suspension/closure does not delete or rewrite existing bookings, holds, stock commitments, room allocations, audit logs or media history.
- Public portfolio publication requires active entity status, active category approval, approved moderation state and active clean media.
- Media upload does not imply publication or grant rights beyond the recorded consent.
- Subscription payer, billing account and entitlement relationships must not become ownership or workspace permissions.

## 4. Implementation sequence after Phase 0

Do not combine these into one migration or PR.

### Phase 1 — Provider Entity operational authorization foundation

- Add a provider-entity-scoped authorization contract for operational services.
- Add entity-scoped provider profile and offering read contracts.
- Add entity-scoped offering draft creation/update/publish only after the offering ownership path and relational media attachment constraints are proven.
- Keep legacy Organization paths unchanged.
- Add positive and negative integration tests, including cross-entity ID substitution and suspended/closed entity behavior.

### Phase 2 — Locations and inventory ownership

- Migrate fulfilment locations and quantity-pool stock operations to the Provider Entity boundary.
- Then migrate time-slot resources, groups, occurrences and occupancy.
- Then migrate accommodation properties, room categories, allocations and room-night holds.
- Preserve composite ownership constraints, immutable history, active holds and confirmed commitments.
- No broad ownership backfill before read-only production row reconciliation.

### Phase 3 — Booking and service-context reconciliation

- Separate provider ownership from event/Organization service engagement.
- Preserve legacy `providerOrganizationId` as historical provenance until its semantics and all consumers are reconciled.
- Implement accommodation hold-to-booking conversion only after booking ownership and Commerce handoff contracts are approved.
- Do not implement payment collection inside inventory or booking ownership services.

### Phase 4 — Reconciliation and legacy contract

- Reconcile every active provider profile, application, offering, inventory record, media asset and booking to one owner root.
- Verify no unmapped active records and no cross-entity references.
- Only then remove legacy Organization ownership columns and obsolete authorization fallbacks in a separately reviewed contract migration.

### Phase 5 — Commercial entitlements

- Implement provider subscriptions only after Provider Entity is the stable ownership root.
- Attach subscription entitlement to the Provider Entity; model payer separately.
- Enforce capability-based plans and shared provider-wide location/staff allowances.
- Keep staffing excluded from the first subscription phase.
- Do not introduce a monthly cap on confirmed customer bookings.
- Payment collection and platform fees remain integrated through the separate Commerce/Payments boundary.

## 5. Phase 1 acceptance gate

Phase 1 is complete only when:

- An approved Provider Entity can read and manage its provider profile and offering drafts without an Organizer Organization.
- All operations verify entity controller and entity lifecycle state server-side.
- An unrelated user, another Provider Entity controller, or an Organization member cannot access the entity's offerings by changing identifiers.
- Entity-owned media attachments cannot cross Provider Entity boundaries.
- Published offering versions remain immutable; draft editing does not mutate published content.
- Category approval and public category activation are both enforced at the appropriate publication/booking gates.
- Existing Organization-owned provider workflows pass regression tests unchanged.
- No production data migration or legacy ownership removal is included in this phase.

## 6. Explicit exclusions

This decision record does not authorize:

- Production database writes, backfills, destructive migrations or ownership reassignment.
- Removing Organization provider routes or columns.
- Rewriting historical bookings or provider organization references.
- Customer checkout, payment capture, refunds or settlement.
- Provider staffing/delegated access.
- Subscription billing or entitlement enforcement.
- Public frontend onboarding or workspace UI before the backend contracts are stable.

## 7. Phase 0 exit checklist

- [x] Inspect current Provider Entity schema and migrations.
- [x] Inspect entity creation, application, authorization and portfolio implementation.
- [x] Confirm Organization-scoped provider workspace contracts remain in place.
- [x] Confirm bookings still require provider Organization context.
- [x] Record ownership cardinality, duplicate detection, minimum business data and lifecycle recommendations.
- [x] Define event service engagement separately from Provider Entity ownership.
- [x] Define legacy compatibility and safe migration gates.
- [x] Product owner accepts the D1–D8 policy baseline; approval was given on 2026-12-17.
- [ ] Read-only production data preflight is completed before any backfill/contract migration.

**Phase 0 conclusion:** The first safe implementation slice is Provider Entity operational authorization and entity-scoped offering workspace contracts. Do not start an ownership backfill or subscription implementation before that slice and its regression coverage are complete.
