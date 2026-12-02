# Ticket Catalogue & Inventory — Implementation Audit

**Repository:** `Olexxee/Events`  
**Frontend:** `Olexxee/event-frontend`  
**Audit date:** 2026-12-02  
**Scope:** Ticket catalogue, organizer inventory controls, public catalogue visibility, inventory holds, and the boundary to future Commerce/Payments work.  
**Decision:** Audit only. No runtime code, schema, migration, or production data was changed.

## Executive assessment

The backend contains a useful first slice: ticket types, immutable version-one price/benefit snapshots, public and organizer catalogue reads, idempotent ten-minute holds, synchronous expiry handling, transactional audit/outbox writes, and row-locked multi-type inventory allocation.

It is not yet a complete organizer Ticketing module. The frontend still renders a status placeholder. The backend has no ticket-type update/pause/archive/capacity-management endpoints, no hold inspection endpoint, no hold consumption/fulfilment contract, and no issued-ticket, transfer, QR, or admission models. Those absences are consistent with the approved design's staged implementation boundary; they must not be presented as working features.

Two defects should be fixed before building the frontend against this API:
1. The ticket price validator's digit expression is double-escaped and does not match ordinary numeric strings.
2. Public catalogue eligibility and hold-creation eligibility apply different source restrictions for invitation-only visibility.

## 0. Remediation status

- **P2 hold idempotency, release concurrency, public schedule eligibility, and organizer read access:** implemented on PR #70 with PostgreSQL regression coverage; exact-head CI and merge are pending.

- **P1 price validator:** corrected and merged in PR #68. The request schema accepts digit-only minor-unit strings and rejects signed, decimal, whitespace, empty, and overlong values. Automated validator coverage added.
- **P1 catalogue/hold access mismatch:** corrected and merged in PR #68. Both paths use the same eligibility helpers, with matrix coverage for supported visibility/access-policy combinations and grant sources.
- Merge status does not prove production deployment or a successful live user journey; production smoke testing remains outstanding.

## 1. Existing implementation verified

### Backend

| Capability | Evidence | Assessment |
|---|---|---|
| Ticket type creation | `POST /managed/events/:eventId/ticket-types` | Implemented |
| Organizer catalogue read | `GET /managed/events/:eventId/ticket-types` | Implemented |
| Public/current-user catalogue read | `GET /events/:eventId/ticket-types` | Implemented |
| Hold creation | `POST /events/:eventId/ticket-holds` | Implemented |
| Hold release | `POST /ticket-holds/:id/release` | Implemented |
| Price/benefit version 1 | `TicketTypeVersion` | Implemented |
| Inventory availability | capacity − issued quantity − active unexpired holds | Derived |
| Atomic multi-type hold | Serializable transaction; sorted `FOR UPDATE` locks | Implemented |
| Hold expiry | Ten-minute hold; stale holds expired synchronously during allocation | Implemented |
| Audit/outbox | Creation and release transitions | Implemented |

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

## 2. Findings requiring correction

### P1 — Price validation rejects normal numeric prices

**Location:** `src/modules/ticketing/ticketing.validators.ts:17`

The current expression is written as `/^\\d{1,18}$/` in the source (two backslashes in the regular-expression literal). That matches a literal backslash followed by the letter `d`, not a sequence of decimal digits. A normal input such as `"250000"` therefore fails request validation before `createTicketTypeController` reaches the database layer.

The integration tests call `createTicketType` directly and do not exercise this HTTP validator, which is why they do not catch it.

**Required correction:** use the single-backslash digit class `/^\d{1,18}$/` and add a validator/controller test accepting valid digit strings while rejecting empty, signed, decimal, whitespace, and overlong values.

### P1 — Invitation-only catalogue and hold checks disagree

**Locations:**
- `src/modules/ticketing/ticketing.db.ts:189-202` — public catalogue access check
- `src/modules/ticketing/ticketing.db.ts:367-380` — hold creation access check

The public catalogue restricts grant sources to `INVITATION` or `PLATFORM` only when `accessPolicy === "INVITATION_ONLY"`. Hold creation applies that restriction when either `visibility === "INVITATION_ONLY"` **or** `accessPolicy === "INVITATION_ONLY"`.

For a valid event configuration with invitation-only visibility and a different access-policy value, a user with a checkout-capable grant from another source can receive the ticket catalogue but then be rejected when creating a hold. The same mismatch can occur when visibility and access policy are combined.

**Required correction:** extract one shared eligibility predicate/service contract and use it for both catalogue visibility and hold creation. Add matrix tests for every supported `visibility × accessPolicy × grant source` combination. The UI must never advertise a ticket as selectable if the hold endpoint will reject the same user for access-policy reasons.

## 3. Further backend hardening

### P2 — Idempotency comparison omits checkout reference

**Location:** `src/modules/ticketing/ticketing.db.ts:299-309`

When an existing hold is found for the same user and idempotency key, the implementation compares event ID, ticket type IDs, and quantities. It does not compare `checkoutReference`. Reusing the key with a different checkout reference can return the original active hold rather than reporting key reuse.

**Correction in PR #70:** replay comparison now includes nullable checkout reference alongside event and ticket-type quantities. Regression coverage verifies same-payload replay and changed checkout reference/quantity. A canonical request hash is not needed for this bounded current contract.

### P2 — Organizer read access is blocked outside PUBLISHED

**Location:** `src/modules/ticketing/ticketing.db.ts:25-61` (shared organizer assertion)

The shared organizer guard used by ticket-type creation and the organizer catalogue read requires the event to be exactly `PUBLISHED`. This prevents organizers from even reading their ticket catalogue after an event transitions to `SALES_PAUSED` or `ONGOING`, when inventory visibility and operational control are still useful.

**Correction in PR #70:** organizer authorization is now separate from ticket creation's PUBLISHED + CLEAR requirement. Authorized organizers can read inventory while SALES_PAUSED and ONGOING; ticket creation remains restricted.

### P2 — Public catalogue can outlive the event schedule

**Location:** `src/modules/ticketing/ticketing.db.ts:160-182`

The public catalogue checks event status, moderation, organization status, and platform holds, but does not load/check the event's latest schedule end. Hold creation does check the latest schedule end and rejects holds after it. If an event remains in `PUBLISHED` after its scheduled end, the public endpoint can return apparently available ticket types that cannot be held.

**Correction in PR #70:** public catalogue reads now calculate the latest schedule end and reject the catalogue after the admission window, matching hold creation.

### P2 — Hold release transition is not explicitly concurrency-guarded

**Location:** `src/modules/ticketing/ticketing.db.ts:516-550`

Release reads an ACTIVE hold and then unconditionally updates it. Sequential repeat calls are idempotent, but concurrent release calls can both read ACTIVE and attempt to write audit/outbox records. The database transition should be conditional/locked so exactly one terminal transition owns the audit and outbox event.

**Correction in PR #70:** release now uses a conditional ACTIVE-to-terminal update. Only the request that changes the row writes the audit/outbox records; concurrent losers return the persisted terminal state. PostgreSQL coverage asserts one audit and one outbox record.

## 4. Missing capabilities — explicit implementation backlog

These are not necessarily defects in the first implementation slice. They are prerequisites for a complete organizer/customer experience.

| Priority | Capability | Current state | Required contract |
|---|---|---|---|
| P1 | Organizer catalogue editor | Missing | Create, edit through immutable versions, pause/resume, archive |
| P1 | Capacity management | Create-time capacity only | Audited capacity increase; reject reductions below active holds + issued quantity |
| P1 | Organizer inventory controls | Read summary only | Per-type capacity, held, issued, available, sales window, status |
| P1 | Hold inspection | No read endpoint | User-scoped hold status, lines, expiry, and checkout reference |
| P1 | Public ticket selection | Backend read exists; frontend absent | Ticket cards, quantity limits, sold-out/sales-window states, access-required state |
| P1 | API contract tests | Only DB-layer tests currently cover core holds | Route auth, validation, response DTO, access matrix and error mapping |
| P2 | Hold consumption | Missing | Internal idempotent consume operation bound to verified order-item fulfilment |
| P2 | Ticket issuance | Missing | One ticket per admission unit, only after verified paid order item or confirmed free order |
| P2 | Customer ticket wallet | Missing | Own tickets, holder, status, event and authenticated QR retrieval |
| P2 | Transfers | Missing | Recipient acceptance, one pending transfer, old credential invalidation |
| P2 | Admission operations | Missing | Event-scoped staff roles, online validation, atomic one-time check-in |
| P2 | Entitlements | Missing | Versioned ticket benefits and atomic bounded redemption |
| P2 | Expiry worker/observability | Synchronous correctness exists | Durable cleanup/metrics/alerts; worker must not own expiry correctness |

## 5. Test coverage assessment

The PostgreSQL integration suite currently has four database tests:
1. Version-one price and benefit snapshot creation.
2. Atomic multi-ticket-type hold creation and ten-minute expiry.
3. Competing concurrent holds cannot oversell the final unit.
4. Expired holds are released synchronously before a new allocation.

CI provisions PostgreSQL 16, deploys migrations, and runs the test suite with `DATABASE_URL` set, so this suite is enabled in CI. However, the suite does not currently test the HTTP validators/routes, the invitation-only access matrix, idempotency-key payload mismatch, concurrent hold release, organizer permissions across event states, or a full checkout/fulfilment lifecycle.

The concurrency hold test is a good foundation, but it does not prove ticket issuance correctness because ticket issuance and hold consumption do not exist yet.

## 6. Recommended implementation order

The dependency graph should be respected; do not start with checkout or QR screens.

1. **Close P1 backend defects:** price validator and shared access-eligibility rule; add route-level tests.
2. **Harden inventory commands:** idempotency fingerprint, conditional hold release, event schedule rule, and organizer read authorization.
3. **Complete organizer catalogue APIs:** update/version, pause/resume, archive, capacity adjustment, inventory summary, hold inspection.
4. **Build organizer Ticket Catalogue UI:** event-scoped ticket types, create/edit/version flow, sales windows, per-order limits, capacity and inventory states.
5. **Build public ticket selection UI:** display the server-authoritative catalogue and access/sales availability. Do not create an order or collect payment in this slice.
6. **Design Commerce boundary:** order and order-item contract, free-registration policy, hold-to-order binding, and compensation/reconciliation behavior.
7. **Only after Commerce is specified:** consume holds, issue tickets from verified fulfilment, then transfers, QR admission and entitlements.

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

**Audit conclusion:** the existing inventory foundation is worth keeping. Fix the two P1 defects and harden the existing hold lifecycle before exposing it in the organizer UI. Then complete organizer catalogue management and public ticket selection as a deliberately non-payment slice.
