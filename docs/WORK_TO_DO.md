## Active phase: Provider ownership, Showcase and platform-relevant onboarding

- [x] Lock Phase 1 onboarding as platform-relevant verification, not universal personal KYC, in [docs/PLATFORM_RELEVANT_PROVIDER_VERIFICATION_POLICY.md](PLATFORM_RELEVANT_PROVIDER_VERIFICATION_POLICY.md).
- [x] Define **Provider Showcase** as the customer-facing collection of provider photos, videos, portfolio links and work examples; separate public Showcase media from exceptional restricted verification records.
- [x] Separate profile/marketplace display permission, optional platform promotional reuse consent and third-party usage agreement; no blanket promotional licence.
- [x] Define the current top-level category baseline and initial category/Showcase/evidence matrix in [docs/VYBE_PROVIDER_CATEGORY_AND_SHOWCASE_MATRIX.md](VYBE_PROVIDER_CATEGORY_AND_SHOWCASE_MATRIX.md).
- [x] Audit existing Vybe category, offering, inventory, quote, reservation, accommodation and booking contracts in [docs/VYBE_CATEGORY_INVENTORY_BOOKING_COMPATIBILITY_AUDIT.md](VYBE_CATEGORY_INVENTORY_BOOKING_COMPATIBILITY_AUDIT.md); align candidate taxonomy limitations in the category matrix.
- [ ] Define Provider Entity-owned media and consent records; do not reuse organization-scoped media authorization. Current MediaAsset and upload authorization are Organization-rooted.
- [ ] Define Provider Entity ownership, individual/business representative authority and standalone application contracts. Current applications, profiles, approvals, offerings, inventory and booking records remain Organization-rooted.
- [ ] Resolve booking quote gaps (quantity-pool/time-slot), accommodation booking conversion, age-restricted drinks boundary, VIP/Ticketing separation, and booking verifier money serialization before any Commerce adapter work.
- [ ] Build the standalone Vybe provider application and Showcase workspace after backend contracts are stable.
- [ ] Integrate subscription entitlements only after provider ownership, category approval and media permissions are enforced.

**Phase guardrails:** No default government ID/NIN/passport/DOB/residential-address collection. No social media account credentials. Showcase upload is not publication. Promotional reuse is optional and separately revocable. Subscription payment cannot purchase verification or category approval.

---

# Work To Do — Events Platform

## Active: PostgreSQL integration-test isolation and transaction hardening

- [x] Require an explicit local `TEST_DATABASE_URL` for Vitest and reject remote/non-test database hosts before any integration test executes.
- [x] Provide a disposable PostgreSQL 16 Docker Compose service and local setup instructions.
- [x] Make CI supply the same explicit test-database variable while keeping migrations and tests on the CI PostgreSQL service.
- [x] Remove the duplicate Vybe category-activation read while retaining the transactional shared lock; recheck provider-approval expiry when acquiring its lock.
- [x] Add regression coverage proving inactive Vybe categories cannot receive inventory allocations.
- [ ] Verify the full PostgreSQL integration suite, typecheck, lint, format check and build on the exact PR head before merge.
- [ ] Keep local test data disposable; never point integration tests at the development or production Neon database.


Updated: 2026-12-08

## Completed: Vybe inventory private evidence migrations

- [x] Complete the shared private inventory evidence ledger and domain migrations for stock movements, quantity-pool allocations, accommodation supply and time-slot supply in backend PRs [#89](https://github.com/Olexxee/Events/pull/89), [#90](https://github.com/Olexxee/Events/pull/90), [#91](https://github.com/Olexxee/Events/pull/91), [#92](https://github.com/Olexxee/Events/pull/92) and [#93](https://github.com/Olexxee/Events/pull/93). Main CI passed after PR #93 in [run #47333460928](https://github.com/Olexxee/Events/actions/runs/47333460928).

## Active phase: Vybe provider inventory lifecycle

- [x] Merge the food and beverage inventory design gate in [PR #78](https://github.com/Olexxee/Events/pull/78) after exact-head CI passed.
- [x] Implement organization-scoped sellable variants and approved fulfilment locations in [PR #79](https://github.com/Olexxee/Events/pull/79).
- [x] Implement location + variant stock balances and append-only movement ledger with database constraints in [PR #79](https://github.com/Olexxee/Events/pull/79).
- [x] Add PostgreSQL tests for movement idempotency, concurrency, quarantine, stock non-negativity, authorization and audit/outbox atomicity in [PR #79](https://github.com/Olexxee/Events/pull/79).
- [x] Add immutable sellable variant commercial versions and server-issued NGN quote snapshots in this phase.
- [x] Add quote-backed stock reservations bound to variant, location and immutable quote; implement idempotent creation, customer release and independent expiry sweep in this phase.
- [x] Migrate food/beverage stock movement evidence to the shared private ledger in [PR #90](https://github.com/Olexxee/Events/pull/90).
- [x] Migrate quantity-pool allocation creation and adjustments to verified private evidence; preserve legacy references as unverified history in [PR #91](https://github.com/Olexxee/Events/pull/91).
- [ ] Wire trusted Commerce commit/release and provider fulfilment only after the reservation contract is implemented; do not expose commit as a customer API.
- [ ] Keep alcoholic beverages, delivery, event allocations, variable-weight items, batch/expiry tracking and payments out of this slice.

- [x] Add organization-scoped, cursor-paginated provider reads for locations, sellable variants/current price versions, stock balances and movement history in backend [PR #82](https://github.com/Olexxee/Events/pull/82).
- [x] Add organization-scoped, optimistic-concurrency pause/resume controls for locations and variants; preserve active holds and allow physical corrections while paused in backend [PR #83](https://github.com/Olexxee/Events/pull/83).
- [x] Approve the private provider evidence architecture in [docs/VYBE_PRIVATE_EVIDENCE_DESIGN.md](VYBE_PRIVATE_EVIDENCE_DESIGN.md).
- [x] Implement private provider evidence uploads, ClamAV fail-closed scanning, authenticated Cloudinary storage, verified organization ownership, legacy evidence re-upload migration, API-proxied downloads and access auditing in [PR #85](https://github.com/Olexxee/Events/pull/85).
- [ ] Provision ClamAV on the private service network and configure/verify `CLAMAV_HOST` / `CLAMAV_PORT` in the production runtime before enabling private evidence uploads.
- [ ] Add upload and download rate limits before production rollout.
- [ ] Define evidence retention, deletion, legal-hold and applicant-withdrawal policy before production rollout.
- [ ] Build the provider-side inventory workspace UI on top of the completed read and lifecycle APIs.

This is the implementation queue, not a statement that listed capabilities already exist. Keep work dependency-ordered and update this file as items are merged.

## Completed: Ticketing inventory, organizer API, and organizer UI

- [x] Bind hold idempotency to event, checkout reference, and exact ticket-type quantities.
- [x] Make ACTIVE-to-terminal hold release conditional so audit/outbox records are emitted once.
- [x] Enforce the latest event schedule end in public ticket catalogue reads.
- [x] Separate organizer authorization from ticket-creation lifecycle restrictions; retain organizer catalogue reads during SALES_PAUSED and ONGOING.
- [x] Add PostgreSQL regression coverage for the hold-lifecycle invariants.
- [x] Merge PR #70 after exact-head CI passed: [PR #70](https://github.com/Olexxee/Events/pull/70), [CI run #624](https://github.com/Olexxee/Events/actions/runs/46970041538).
- [x] Define the organizer management permission, lifecycle, versioning, capacity, and hold-inspection contract in [docs/TICKETING_ORGANIZER_MANAGEMENT_DESIGN.md](TICKETING_ORGANIZER_MANAGEMENT_DESIGN.md), merged in [PR #71](https://github.com/Olexxee/Events/pull/71).
- [x] Implement immutable ticket version updates with expected-version conflict protection.
- [x] Implement sales-window and per-order-rule updates.
- [x] Implement ACTIVE/PAUSED/ARCHIVED lifecycle commands; ARCHIVED is terminal and cannot retain active holds.
- [x] Implement audited capacity adjustments with expected-capacity protection and the invariant: capacity >= issued quantity + active unexpired holds.
- [x] Implement event-scoped, cursor-paginated organizer hold inspection without buyer PII or checkout references.
- [x] Add PostgreSQL concurrency and HTTP contract tests for authorization, validation, state transitions, audit/outbox, inventory invariants, and hold privacy.
- [x] Merge organizer API PR #72 after exact-head CI passed: [PR #72](https://github.com/Olexxee/Events/pull/72), [CI run #634](https://github.com/Olexxee/Events/actions/runs/46974105701).
- [x] Replace the frontend organizer Ticketing placeholder with the event-scoped catalogue, versioning, sales rules, lifecycle, capacity and hold-inspection workspace in [frontend PR #47](https://github.com/Olexxee/event-frontend/pull/47). Exact-head frontend CI passed in [run #151](https://github.com/Olexxee/event-frontend/actions/runs/46976725298).
- [x] Allow anonymous catalogue reads only for PUBLIC + OPEN events; restricted catalogues still require authentication and existing access-grant checks. Implemented in [PR #74](https://github.com/Olexxee/Events/pull/74), [CI run #641](https://github.com/Olexxee/Events/actions/runs/46978432063).
- [x] Add the public event ticket-selection preview with local quantity selection and exact NGN subtotal; no holds or checkout. Merged in [frontend PR #48](https://github.com/Olexxee/event-frontend/pull/48), [CI run #153](https://github.com/Olexxee/event-frontend/actions/runs/46980099992).
- [ ] Run production smoke tests after deployment; verify the actual deployed backend/frontend commits and organizer API journey before marking production verification complete.

## Active phase: Ticketing–Commerce reservation lifecycle

- [x] Audit Ticketing, Vybe booking, Commerce and outbox boundaries; preserve domain ownership and cross-domain saga constraints in [docs/COMMERCE_CONTRACT_REVIEW.md](COMMERCE_CONTRACT_REVIEW.md) and [docs/COMMERCE_ORCHESTRATION_DESIGN.md](COMMERCE_ORCHESTRATION_DESIGN.md).
- [x] Review and implement the Commerce order, item, reservation-group, command and transition persistence foundation in [PR #105](https://github.com/Olexxee/Events/pull/105).
- [x] Implement customer-scoped order idempotency, immutable item snapshots and order read APIs in [PR #106](https://github.com/Olexxee/Events/pull/106).
- [x] Implement atomic, event-grouped Ticketing reservation initiation in [PR #107](https://github.com/Olexxee/Events/pull/107).
- [x] Implement the dedicated leased reservation worker, stable Ticketing idempotency, authoritative quote persistence, retries and multi-event compensation in [PR #109](https://github.com/Olexxee/Events/pull/109).
- [x] Add bounded, concurrency-safe Ticketing hold expiry with one terminal audit record and deduplicated outbox event; reconcile expired event holds into Commerce and compensate other still-active event groups in [PR #112](https://github.com/Olexxee/Events/pull/112). Exact-head CI and main CI passed.
- [ ] Implement the operator visibility and audited dead-letter RELEASE recovery contract in [docs/COMMERCE_RESERVATION_RECOVERY_DESIGN.md](COMMERCE_RESERVATION_RECOVERY_DESIGN.md); keep workers disabled until verified.
- [ ] Add the deterministic PostgreSQL multi-event reserve/expiry race test specified in [docs/COMMERCE_RESERVATION_RECOVERY_DESIGN.md](COMMERCE_RESERVATION_RECOVERY_DESIGN.md); prove late-acquired holds are durably released and terminalization is blocked.
- [x] Approve the Ticketing hold consumption and per-unit admission credential contract in [docs/TICKETING_ISSUANCE_DESIGN.md](TICKETING_ISSUANCE_DESIGN.md), merged in [PR #114](https://github.com/Olexxee/Events/pull/114).
- [x] Add the per-unit issued-ticket schema foundation in [PR #115](https://github.com/Olexxee/Events/pull/115) and atomic hold consumption/credential issuance in [PR #116](https://github.com/Olexxee/Events/pull/116).
- [ ] Add admission validation and check-in lifecycle after ticket issuance.
- [ ] Add a server-issued immutable quote snapshot contract to every supported Vybe booking adapter before adding Vybe reservation groups to Commerce. Current Commerce reservation worker is Ticketing-only; accommodation remains excluded.
- [ ] Wire the existing Vybe booking converter through a trusted Commerce confirmation adapter only after its cross-domain contract is approved.
- [ ] Keep customer selection preview-only until the complete free-order fulfilment path or trusted Payments handoff is implemented.
- [ ] Keep Payments provider integration for the final phase; never treat a reservation or order intent as payment confirmation.

## Vybe provider identity and subscription foundation

- [x] Record the Phase 1 provider identity, ownership, account-separation, lifecycle and migration design in [docs/VYBE_PROVIDER_IDENTITY_OWNERSHIP_DESIGN.md](VYBE_PROVIDER_IDENTITY_OWNERSHIP_DESIGN.md).
- [x] Lock the product boundary: organizer and Vybe provider accounts are independent; the same person may separately own both, but there is no shared identity, role, permission, or subscription.
- [x] Exclude provider staffing from Phase 1: no staff accounts, invitations, team roles, delegated permissions, or staff allowances.
- [x] Confirm that Free providers may operate every approved category within basic limits; managed locations and active offerings use provider-wide allowances; confirmed bookings have no monthly cap.
- [x] Set Phase 1 ownership baseline: individual-owned provider or business-owned provider with one designated accountable representative; joint provider ownership and provider staffing are excluded.
- [x] Lock one human User/login with independent Organizer and Provider domain entities; retain User-scoped credentials, sessions, verification and recovery. No separate Organizer/Provider login identities or duplicate accounts.
- [x] Complete a read-only audit of the current user/session authentication flow and organization-owned Vybe provider application/approval path against the agreed target boundary.
- [x] Document the current-state mismatch, target identity/provider entity model, migration principles, API authorization boundary, dependency order and implementation gate in [docs/VYBE_ACCOUNT_AND_PROVIDER_OWNERSHIP_MIGRATION_DESIGN.md](VYBE_ACCOUNT_AND_PROVIDER_OWNERSHIP_MIGRATION_DESIGN.md).
- [x] Inventory current Provider Profile/Application, approval, offering, location, inventory, reservation, time-slot, accommodation, booking, evidence and media ownership paths in [docs/VYBE_PROVIDER_ENTITY_OWNERSHIP_TRANSITION_DESIGN.md](VYBE_PROVIDER_ENTITY_OWNERSHIP_TRANSITION_DESIGN.md). Audit/outbox actor provenance must remain User-scoped; resource scope resolves through the owning Provider Entity.
- [x] Approve Provider Entity cardinality: at most one active individual-owned Provider Entity per User; multiple distinct business-owned Provider Entities may be represented by one User; one User may also independently hold an individual Provider Entity and represent business entities. Enforce individual cardinality with a partial unique index; do not constrain business representatives by User ID.
- [ ] Define jurisdiction-aware identity/business verification evidence, representative authority checks, expiry and re-verification policy.
- [x] Resolve AccountIdentity strategy: retain the existing User as the sole human authentication principal; do not add a separate Organizer/Provider account identity. Preserve existing User-scoped credential, session, verification and recovery records.
- [ ] Define provider verification, review, rejection, resubmission, appeal, suspension, reinstatement, transfer, and closure policies.
- [x] Define the Provider Entity ownership root, provider-scoped authorization contract, target API boundary, legacy route adapter constraints and expand/backfill/enforce/contract migration sequence in [docs/VYBE_PROVIDER_ENTITY_OWNERSHIP_TRANSITION_DESIGN.md](VYBE_PROVIDER_ENTITY_OWNERSHIP_TRANSITION_DESIGN.md).
- [x] Define the Provider-to-Organization engagement boundary and distinguish legacy provider-Organization provenance from future customer/event service context in the ownership transition design.
- [ ] Only after provider identity and ownership are settled, define provider subscription lifecycle and validate numerical shared/category-specific entitlements against actual data models.
- [ ] Keep provider staffing and team-management design deferred until provider identity, ownership, subscription lifecycle and entitlements are stable.

### Unified human identity and domain ownership (2026-12-12)

- [x] Lock one human `User` and one login across Organizer, Vybe Provider and Brand contexts; reject separate Organizer/Provider credentials and duplicate user accounts.
- [x] Lock independent domain entities, ownership, subscriptions and authorization; workspace switching is navigation only and never grants permissions.
- [x] Lock Phase 1 Organizer cardinality: one active accountable organizer user per Organization; no additional organizer admins, members, staff or delegated access.
- [x] Confirm an Organizer may independently own or represent a Vybe Provider business using the same human login; Organizer status never grants Provider approval or access.
- [x] Define Provider Entity individual/business ownership with one designated business representative; keep provider staffing excluded.
- [x] Define Brand as a separate entity with explicit ownership/control relationships; do not equate Brand, Organization and Provider.
- [x] Record verified post-reset production baseline: all 73 application tables had zero rows and 41 completed Prisma migration records were retained; repeat read-only counts immediately before migration and verify other environments independently.
- [x] Publish [Platform Identity and Domain Ownership Architecture](PLATFORM_IDENTITY_AND_DOMAIN_OWNERSHIP_ARCHITECTURE.md) as the canonical identity and ownership decision.
- [ ] Verify production table row counts for User/security records and all Organizer, Provider, Brand, media, booking, inventory and subscription tables before the first schema migration.
- [ ] Baseline and regression-test login, refresh, logout, verification, password recovery and session revocation before schema changes.
- [ ] Audit every organization membership write/read path and design the one-active-organizer-per-organization database/service enforcement.
- [ ] Finalize whether one user may own multiple Organizations and define reviewed ownership transfer.
- [ ] Finalize Brand owner/control cardinality and typed association tables.
- [x] Define Provider Entity-owned media/evidence scope, Showcase attachment and consent boundaries, and migration away from Organization-based asset authorization in the ownership transition design.
- [x] Implement the additive Provider Entity schema and owner/representative constraints in backend PR #141; main CI passed on `99b6327`. No production migration has been run.
- [x] Audit the Organization-rooted provider application, reviewer, evidence, media and profile dependencies in [docs/VYBE_PROVIDER_APPLICATION_OWNERSHIP_MIGRATION_AUDIT.md](VYBE_PROVIDER_APPLICATION_OWNERSHIP_MIGRATION_AUDIT.md).
- [ ] Finalize Provider Entity lifecycle policy: rejection/resubmission eligibility, appeal window, representative-change evidence and suspension/closure handling for existing bookings.
- [ ] Define jurisdiction-specific business verification and representative-authority evidence before enabling business approval; do not collect personal government ID by default.
- [ ] Implement XOR ownership paths for legacy Organization and new Provider Entity applications, profiles and media assets, with PostgreSQL constraint tests.
- [ ] Implement Provider Entity controller authorization and reviewer conflict checks without Organization permission inheritance.
- [ ] Implement independent grouped Provider Entity application submission, review, evidence upload/download, approval and audit/outbox while preserving legacy Organization workflows.
- [ ] Migrate provider reads/writes and frontend contracts to Provider Entity authorization; retire Organization-rooted provider ownership only after data reconciliation and telemetry.
- [ ] Integrate frontend workspace switching and public Vybe application only after backend contracts are implemented.

## Vybe marketplace scope expansion

- [x] Confirm the broader Vybe direction: food, beverages, nightlife/VIP, accommodation, wellness, recreation and other bookable experiences/services.
- [x] Audit category fit, inventory semantics, fulfilment modes, composite packages and compliance gates in [docs/VYBE_MARKETPLACE_SCOPE_AUDIT.md](VYBE_MARKETPLACE_SCOPE_AUDIT.md).
- [ ] Approve the controlled category/subcategory taxonomy and required provider evidence per category.
- [ ] Decide food/beverage stock ownership granularity (provider-wide, location-level or event-allocated) and supported fulfilment modes for the first slice.
- [ ] Define explicit product variants/units, stock-on-hand, available-to-sell, adjustments, order cut-offs and preparation lead times before food/drink pre-orders.
- [ ] Design composite package components and component-level reservation/compensation before offering bundles such as VIP table + bottle package.
- [ ] Define jurisdiction-specific alcohol licensing, age verification, responsible-service and fulfilment controls before activating alcoholic offers.
- [ ] Select the first non-accommodation category slice based on provider operations and customer demand; do not activate all categories together.
- [ ] Keep category-specific inventory strategies; do not force stock, appointments, exclusive resources and room-nights into one model.

## Parallel Vybe readiness work

- [x] Audit Vybe customer, provider, inventory, booking and Commerce boundaries in [docs/VYBE_COMMERCE_INTEGRATION_AUDIT.md](VYBE_COMMERCE_INTEGRATION_AUDIT.md).
- [x] Define a server-issued Vybe quote snapshot contract bound to the selected offering version, immutable variant price version, currency, quantity and quote expiry.
- [x] Persist immutable quote/price snapshots; reject client-supplied prices. See the variant pricing and quote implementation PR for this phase.
- [x] Add the typed Vybe inventory evidence ledger, one-file/one-evidence constraints and shared private-asset validator in backend PR #89.
- [x] Migrate food/beverage stock movement evidence to verified private media assets; preserve legacy references as `LEGACY_UNVERIFIED`, remove the raw reference column, and cover valid/invalid evidence and idempotent replay in PostgreSQL tests (this PR).
- [x] Migrate quantity-pool allocations and accommodation capacity/allocations/adjustments to the private media contract using [docs/VYBE_INVENTORY_EVIDENCE_MIGRATION_DESIGN.md](VYBE_INVENTORY_EVIDENCE_MIGRATION_DESIGN.md); see backend PRs [#91](https://github.com/Olexxee/Events/pull/91) and [#92](https://github.com/Olexxee/Events/pull/92) (both merged).
- [x] Migrate time-slot occurrence, resource-group, resource and membership supply evidence to the private media contract in [PR #93](https://github.com/Olexxee/Events/pull/93); merged at `feee189` and verified by main CI run [#47333460928](https://github.com/Olexxee/Events/actions/runs/47333460928).
- [x] Audit remaining organization-scoped reads, occurrence/resource lifecycle, accommodation allocation reads and auditable adjustment history in [docs/VYBE_PROVIDER_INVENTORY_LIFECYCLE_AUDIT.md](VYBE_PROVIDER_INVENTORY_LIFECYCLE_AUDIT.md).
- [x] Add organization-scoped, cursor-paginated provider reads for quantity pools/allocation history ([PR #95](https://github.com/Olexxee/Events/pull/95)), time-slot occurrences/groups/resources/memberships ([PR #97](https://github.com/Olexxee/Events/pull/97)), and accommodation properties/categories/allocations/per-night adjustment history ([PR #98](https://github.com/Olexxee/Events/pull/98)).
- [x] Define property, room-category and allocation lifecycle transitions, optimistic concurrency, lock order and hold/commitment/cutoff invariants in [docs/VYBE_ACCOMMODATION_LIFECYCLE_DESIGN.md](VYBE_ACCOMMODATION_LIFECYCLE_DESIGN.md).
- [x] Implement versioned property, room-category and allocation pause/resume APIs with hold, commitment, cutoff and audit/outbox guards in backend PR #101.
- [x] Implement expected-version time-slot occurrence updates, pause/resume, schedule and capacity guards, provider authorization, audit/outbox and PostgreSQL regression tests in [PR #99](https://github.com/Olexxee/Events/pull/99).
- [ ] Add category-specific publish-readiness checks that verify actual inventory/supply and recheck readiness during publish; distinguish PUBLISHED from BOOKABLE.
- [ ] Define event-association visibility and discovery rules before exposing EVENT_SPECIFIC or EVENT_ASSOCIATED provider controls.
- [ ] Approve the nine provider/platform cancellation decisions in [docs/VYBE_PROVIDER_PLATFORM_CANCELLATION_DESIGN.md](VYBE_PROVIDER_PLATFORM_CANCELLATION_DESIGN.md).
- [ ] Implement provider booking operations, completion/no-show authorization, cancellation and notification delivery after policy approval.
- [ ] Build customer hold-to-order, booking result, booking history/detail and cancellation UI only after Commerce and trusted fulfilment contracts are working.
- [ ] Design accommodation stay-booking conversion separately for multi-night allocation commitment and cancellation; do not use the existing time-slot booking converter.

## Production verification

- [ ] Run production smoke tests after deployment; verify the actual deployed backend/frontend commits and organizer API journey before marking production verification complete.

## Customer ticket lifecycle hardening — active implementation

**Scope:** backend PostgreSQL integration coverage for the already-merged zero-value fulfilment path. This is additive to the existing product backlog; it does not close the organizer dashboard, Vybe, event-builder, Guest Access, accessibility or production-verification work.

The focused test PR adds coverage for:

- Rejecting zero-value acceptance when any reservation has expired; no fulfilment command may be enqueued.
- Concurrent customer acceptance; exactly one acceptance transition, audit event and fulfilment command per reservation group.
- The worker-paused boundary after acceptance; the order remains `FULFILMENT_PENDING`, the fulfilment command remains pending and no ticket is issued until a worker processes it.
- Partial fulfilment; the order must remain `PARTIALLY_FULFILLED`, preserve the successfully issued ticket, and enqueue/reconcile release of the failed reservation.

**Status:** implementation committed to `test/commerce-zero-value-lifecycle-hardening`; PostgreSQL integration CI and exact-head review are pending. Do not mark these behaviours verified until the integration suite runs against PostgreSQL.
