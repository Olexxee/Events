# Ticket Catalogue & Inventory — Implementation Audit

**Repository:** `Olexxee/Events`  
**Frontend:** `Olexxee/event-frontend`  
**Audit date:** 2026-12-02  
**Scope:** Ticket catalogue, organizer inventory controls, public catalogue visibility, inventory holds, and the boundary to future Commerce/Payments work.  
**Decision:** Audit only. No runtime code, schema, migration, or production data was changed.

## Executive assessment

The backend now contains the catalogue and hold foundation, organizer management APIs, and guest-readable catalogues for PUBLIC + OPEN events. The organizer frontend has an event-scoped Ticketing workspace. The public event detail page still lacks customer-facing ticket selection. Hold consumption/fulfilment, issued-ticket, transfer, QR, and admission models remain absent by design.

Both P1 defects, the P2 hold-lifecycle findings, organizer APIs, organizer UI, and public guest catalogue-read policy are merged. Production smoke testing and public selection UI remain outstanding.

## 0. Remediation status

- **P2 hold idempotency, release concurrency, public schedule eligibility, and organizer read access:** implemented and merged in [PR #70](https://github.com/Olexxee/Events/pull/70). Exact-head CI passed in [run #624](https://github.com/Olexxee/Events/actions/runs/46970041538).
- **Organizer management contract:** documented and merged in [PR #71](https://github.com/Olexxee/Events/pull/71).
- **Organizer management APIs:** implemented and merged in [PR #72](https://github.com/Olexxee/Events/pull/72). Exact-head CI passed in [run #634](https://github.com/Olexxee/Events/actions/runs/46974105701).
- **Organizer Ticketing frontend:** merged in [frontend PR #47](https://github.com/Olexxee/event-frontend/pull/47). Exact-head frontend CI passed in [run #151](https://github.com/Olexxee/event-frontend/actions/runs/46976725298).
- **Public catalogue guest access:** anonymous reads are allowed only for PUBLIC + OPEN events; restricted catalogue reads still require authentication and access grants. Implemented in [PR #74](https://github.com/Olexxee/Events/pull/74); exact-head CI passed in [run #641](https://github.com/Olexxee/Events/actions/runs/46978432063).

- **P1 price validator:** corrected and merged in PR #68. The request schema accepts digit-only minor-unit strings and rejects signed, decimal, whitespace, empty, and overlong values. Automated validator coverage added.
- **P1 catalogue/hold access mismatch:** corrected and merged in PR #68. Both paths use the same eligibility helpers, with matrix coverage for supported visibility/access-policy combinations and grant sources.
- Merge status does not prove production deployment or a successful live user journey; production smoke testing remains outstanding.

## 1. Existing implementation verified

### Backend

| Capability                         | Evidence                                                                        | Assessment                                            |
| ---------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Ticket type creation               | `POST /managed/events/:eventId/ticket-types`                                    | Implemented                                           |
| Organizer catalogue read           | `GET /managed/events/:eventId/ticket-types`                                     | Implemented                                           |
| Public/current-user catalogue read | `GET /events/:eventId/ticket-types`                                             | Implemented                                           |
| Hold creation                      | `POST /events/:eventId/ticket-holds`                                            | Implemented                                           |
| Hold release                       | `POST /ticket-holds/:id/release`                                                | Implemented                                           |
| Immutable version update           | `POST /managed/events/:eventId/ticket-types/:ticketTypeId/versions`             | Implemented in PR #72                                 |
| Sales-rule update                  | `PATCH /managed/events/:eventId/ticket-types/:ticketTypeId/sales-rules`         | Implemented in PR #72                                 |
| Ticket-type lifecycle              | `PATCH /managed/events/:eventId/ticket-types/:ticketTypeId/status`              | Implemented in PR #72                                 |
| Capacity adjustment                | `POST /managed/events/:eventId/ticket-types/:ticketTypeId/capacity-adjustments` | Implemented in PR #72                                 |
| Organizer hold inspection          | `GET /managed/events/:eventId/ticket-holds`                                     | Implemented in PR #72                                 |
| Price/benefit versions             | `TicketTypeVersion`                                                             | Immutable snapshots; version updates create a new row |
| Inventory availability             | capacity − issued quantity − active unexpired holds                             | Derived                                               |
| Atomic multi-type hold             | Serializable transaction; sorted `FOR UPDATE` locks                             | Implemented                                           |
| Hold expiry                        | Ten-minute hold; stale holds expired synchronously during allocation            | Implemented                                           |
| Audit/outbox                       | Creation, release, version, sales-rule, lifecycle, and capacity transitions     | Implemented                                           |

The Ticketing router is mounted under the API version prefix in `src/app.ts`. The route handlers authenticate the caller and validate request bodies before invoking the service/database layer.

### Frontend

The organizer route `/organizer/:organizationId/ticketing` still renders `OrganizerToolPage tool="ticketing"` from `src/modules/organizer/OrganizerToolPages.tsx`. It describes the existing backend foundation and lists the organizer catalogue interface as pending. There is no ticket-specific frontend API client, catalogue editor, inventory screen, or public ticket-selection component in the frontend repository.

### Database

The current schema contains only:

- `TicketType`
- `TicketTypeVersion`
- `TicketHold`
- `TicketHoldLine`

There are no `Ticket`, `TicketTransfer`, `TicketCheckIn`, `TicketEntitlement`, or `EntitlementRedemption` records yet. There is also no Commerce order/order-item model in the current backend module tree.

## 2. Resolved findings (historical audit record)

### P1 — Price validation rejects normal numeric prices [RESOLVED — PR #68]

**Location:** `src/modules/ticketing/ticketing.validators.ts:17`

At audit time, the expression was double-escaped and rejected ordinary digit-only strings such as `"250000"` before the controller reached the database layer. PR #68 corrected it to `/^\\d{1,18}$/` and added validator coverage. The database integration tests call the DB layer directly, so the dedicated validator tests are the relevant regression coverage.

### P1 — Invitation-only catalogue and hold checks disagree [RESOLVED — PR #68]

**Locations:**

- `src/modules/ticketing/ticketing.db.ts:189-202` — public catalogue access check
- `src/modules/ticketing/ticketing.db.ts:367-380` — hold creation access check

At audit time, the public catalogue and hold creation applied different grant-source restrictions for invitation-only configurations. This could allow a user to see a catalogue and then fail to create a hold with the same access grant. PR #68 extracted shared eligibility helpers and added matrix coverage for supported visibility, access-policy, and grant-source combinations.

## 3. Resolved P2 backend hardening

### P2 — Idempotency comparison omits checkout reference [RESOLVED — PR #70]

**Location:** `src/modules/ticketing/ticketing.db.ts:299-309`

When an existing hold is found for the same user and idempotency key, the implementation compares event ID, ticket type IDs, and quantities. It does not compare `checkoutReference`. Reusing the key with a different checkout reference can return the original active hold rather than reporting key reuse.

**Correction in PR #70:** replay comparison now includes nullable checkout reference alongside event and ticket-type quantities. Regression coverage verifies same-payload replay and changed checkout reference/quantity. A canonical request hash is not needed for this bounded current contract.

### P2 — Organizer read access is blocked outside PUBLISHED [RESOLVED — PR #70]

**Location:** `src/modules/ticketing/ticketing.db.ts:25-61` (shared organizer assertion)

The shared organizer guard used by ticket-type creation and the organizer catalogue read requires the event to be exactly `PUBLISHED`. This prevents organizers from even reading their ticket catalogue after an event transitions to `SALES_PAUSED` or `ONGOING`, when inventory visibility and operational control are still useful.

**Correction in PR #70:** organizer authorization is now separate from ticket creation's PUBLISHED + CLEAR requirement. Authorized organizers can read inventory while SALES_PAUSED and ONGOING; ticket creation remains restricted.

### P2 — Public catalogue can outlive the event schedule [RESOLVED — PR #70]

**Location:** `src/modules/ticketing/ticketing.db.ts:160-182`

The public catalogue checks event status, moderation, organization status, and platform holds, but does not load/check the event's latest schedule end. Hold creation does check the latest schedule end and rejects holds after it. If an event remains in `PUBLISHED` after its scheduled end, the public endpoint can return apparently available ticket types that cannot be held.

**Correction in PR #70:** public catalogue reads now calculate the latest schedule end and reject the catalogue after the admission window, matching hold creation.

### P2 — Hold release transition is not explicitly concurrency-guarded [RESOLVED — PR #70]

**Location:** `src/modules/ticketing/ticketing.db.ts:516-550`

Release reads an ACTIVE hold and then unconditionally updates it. Sequential repeat calls are idempotent, but concurrent release calls can both read ACTIVE and attempt to write audit/outbox records. The database transition should be conditional/locked so exactly one terminal transition owns the audit and outbox event.

**Correction in PR #70:** release now uses a conditional ACTIVE-to-terminal update. Only the request that changes the row writes the audit/outbox records; concurrent losers return the persisted terminal state. PostgreSQL coverage asserts one audit and one outbox record.

## 4. Missing capabilities — explicit implementation backlog

These are not necessarily defects in the first implementation slice. They are prerequisites for a complete organizer/customer experience.

| Priority | Capability                   | Current state                                                              | Required contract                                                                                                   |
| -------- | ---------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| P1       | Organizer catalogue editor   | Backend APIs implemented; frontend absent                                  | Event-scoped editor for immutable versions and sales rules                                                          |
| P1       | Capacity management          | Audited backend adjustment API implemented                                 | Organizer UI, reason capture, conflict recovery, invariant visibility                                               |
| P1       | Organizer inventory controls | Backend summary and management APIs implemented                            | UI for capacity, issued, held, available, status, and version history                                               |
| P1       | Hold inspection              | Event-scoped cursor-paginated backend API implemented                      | Organizer UI with hold states and line snapshots; no buyer PII                                                      |
| P1       | Public ticket selection      | Guest-readable backend catalogue for PUBLIC + OPEN events; frontend absent | Ticket cards, quantity limits, sold-out/sales-window states, access-required state, local quantity/subtotal preview |
| P1       | API contract tests           | PostgreSQL-backed HTTP tests cover new management commands                 | Extend as public/customer endpoints are added                                                                       |
| P2       | Hold consumption             | Missing                                                                    | Internal idempotent consume operation bound to verified order-item fulfilment                                       |
| P2       | Ticket issuance              | Missing                                                                    | One ticket per admission unit, only after verified paid order item or confirmed free order                          |
| P2       | Customer ticket wallet       | Missing                                                                    | Own tickets, holder, status, event and authenticated QR retrieval                                                   |
| P2       | Transfers                    | Missing                                                                    | Recipient acceptance, one pending transfer, old credential invalidation                                             |
| P2       | Admission operations         | Missing                                                                    | Event-scoped staff roles, online validation, atomic one-time check-in                                               |
| P2       | Entitlements                 | Missing                                                                    | Versioned ticket benefits and atomic bounded redemption                                                             |
| P2       | Expiry worker/observability  | Synchronous correctness exists                                             | Durable cleanup/metrics/alerts; worker must not own expiry correctness                                              |

## 5. Test coverage assessment

The latest canonical CI run for PR #74 passed Prisma validation, migration deployment, typecheck, lint, formatting, tests, and build in [run #641](https://github.com/Olexxee/Events/actions/runs/46978432063). The suite contains 37 passing test files and 231 passing tests. Coverage includes organizer HTTP authorization and validation, immutable versioning, sales rules, lifecycle transitions, capacity/hold concurrency, hold pagination/privacy, anonymous PUBLIC + OPEN catalogue reads, restricted catalogue authentication, and authenticated-only hold creation. A full checkout/fulfilment lifecycle remains intentionally out of scope.

The concurrency hold test is a good foundation, but it does not prove ticket issuance correctness because ticket issuance and hold consumption do not exist yet.

## 6. Recommended implementation order

The dependency graph should be respected; do not start with checkout or QR screens.

1. **Build public ticket selection UI:** use the guest-readable catalogue for PUBLIC + OPEN events, require sign-in and access grants for restricted events, and support local quantity/subtotal preview. Do not create holds or orders in this slice.
2. **Design Commerce boundary:** order and order-item contract, free-registration policy, hold-to-order binding, and compensation/reconciliation behavior.
3. **Only after Commerce is specified:** consume holds, issue tickets from verified fulfilment, then transfers, QR admission and entitlements.

## 7. Non-negotiable boundaries for the next slice

- Ticket catalogue configuration is not checkout.
- A hold is temporary inventory reservation, not an order, payment, ticket or admission.
- A browser redirect/client state is never proof of payment.
- Do not add a wallet balance, payment-provider integration, payment status controls, revenue reporting, or refunds to this module.
- Paid ticket issuance waits for server-verified payment through the future Payments/Commerce contracts.
- Free tickets still require an inventory-backed, idempotent registration/confirmation workflow.
- Ticketing remains distinct from Vybe bookings and inventory.
- Do not expose QR or check-in UI before ticket credentials and event-scoped staff authorization exist.

---

**Audit conclusion:** the inventory foundation, organizer APIs, organizer Ticketing workspace, and public ticket selection preview are merged and covered by CI. The next dependency-ordered slice is the Commerce order/reservation saga, governed by [docs/COMMERCE_ORCHESTRATION_DESIGN.md](COMMERCE_ORCHESTRATION_DESIGN.md). Holds, checkout, payment, and issuance remain excluded until the required domain contracts exist.
