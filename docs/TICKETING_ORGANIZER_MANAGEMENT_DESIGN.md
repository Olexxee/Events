# Ticketing Organizer Management — Design Contract

**Status:** Implementation contract for the next Ticketing slice  
**Updated:** 2026-12-02  
**Scope:** Organizer management of ticket types, sales rules, capacity, and temporary holds  
**Depends on:** Ticketing catalogue/hold foundation and PR #70 hold-lifecycle hardening  
**Explicitly excludes:** Orders, checkout, Payments, ticket issuance, QR credentials, transfers, admission scanning, refunds, and Vybe inventory

## 1. Purpose

The existing Ticketing foundation supports ticket-type creation, immutable version-one price/benefit snapshots, public and organizer catalogue reads, and atomic inventory holds. This slice completes the organizer's ability to manage that catalogue safely.

It must not imply that a hold is an order or that catalogue configuration is a payment or admission workflow.

## 2. Domain ownership

- **Ticketing** owns admission ticket types, price/benefit versions, sales rules, capacity, temporary holds, and the future ticket/admission lifecycle.
- **Vybe** owns experience/service offerings, provider supply, time slots, accommodation, reservations, and fulfilment. Vybe capacity is never written into Ticketing inventory.
- **Commerce** will later own customer orders, order items, mixed-basket coordination, and fulfilment orchestration.
- **Payments** remains a separate future system. No payment provider, payment status, wallet, checkout, revenue, or refund behavior is added here.

## 3. Authorization contract

Authorization is checked server-side against the event's owning organization on every request. A frontend route guard is not authorization.

| Principal                                         |                 Catalogue read | Create/update ticket type | Capacity/lifecycle changes |                            Inspect event holds |
| ------------------------------------------------- | -----------------------------: | ------------------------: | -------------------------: | ---------------------------------------------: |
| Active organization OWNER                         |                            Yes |                       Yes |                        Yes |                                            Yes |
| Active organization ADMIN                         |                            Yes |                       Yes |                        Yes |                                            Yes |
| Active organization MEMBER                        |                             No |                        No |                         No |                                             No |
| Non-member                                        |                             No |                        No |                         No |                                             No |
| Platform SUPPORT / FINANCE_ADMIN / PLATFORM_ADMIN |             No implicit bypass |        No implicit bypass |         No implicit bypass |                             No implicit bypass |
| Event staff                                       |               No in this slice |                        No |                         No |                                             No |
| Customer                                          | Public eligible catalogue only |                        No |                         No | Own hold only through customer-facing contract |

The organization must be ACTIVE and have an APPROVED organizer application. Membership must be ACTIVE. This preserves the current Ticketing guard and the existing Event manager policy. Platform support and event staff receive no implicit Ticketing mutation authority; any later operational exception requires an explicit, audited permission contract.

## 4. Ticket type state machine

The existing enum is sufficient: `ACTIVE`, `PAUSED`, `ARCHIVED`.

| Current   | Requested       | Result                                                                                |
| --------- | --------------- | ------------------------------------------------------------------------------------- |
| ACTIVE    | PAUSED          | Allowed                                                                               |
| ACTIVE    | ARCHIVED        | Allowed only when no active unexpired holds remain                                    |
| PAUSED    | ACTIVE          | Allowed only when the event is in a sellable management state and moderation is CLEAR |
| PAUSED    | ARCHIVED        | Allowed only when no active unexpired holds remain                                    |
| ARCHIVED  | Any other state | Rejected; archive is terminal                                                         |
| Any state | Same state      | Idempotent no-op; no duplicate audit/outbox event                                     |

Pausing prevents new holds. It does not silently revoke or invalidate holds that were already created; those holds retain their immutable price/benefit snapshots and expire or are explicitly released through the existing hold lifecycle. Archiving is terminal and requires active holds to be cleared first. Issued tickets, once that model exists, must remain historically resolvable after archive.

## 5. Event lifecycle gates

The event lifecycle and moderation state are separate from ticket-type status.

| Operation                      |       PUBLISHED + CLEAR |                 SALES_PAUSED + CLEAR |                 ONGOING | COMPLETED / POSTPONED / CANCELLED |
| ------------------------------ | ----------------------: | -----------------------------------: | ----------------------: | --------------------------------: |
| Create a new ticket type       |                     Yes |                                   No |                      No |                                No |
| Create a new immutable version |                     Yes |                                  Yes |                      No |                                No |
| Update sales rules             |                     Yes |                                  Yes |                      No |                                No |
| Increase capacity              |                     Yes |                                  Yes |                      No |                                No |
| Decrease capacity              | Yes, if invariant holds |              Yes, if invariant holds | Yes, if invariant holds |           Yes, if invariant holds |
| Pause a ticket type            |                     Yes |                                  Yes |                     Yes |                               Yes |
| Resume a ticket type           |                     Yes | Yes, event still blocks public sales |                      No |                                No |
| Archive a ticket type          |                     Yes |                                  Yes |                     Yes |                               Yes |

Any operation that increases exposure (create, version update, sales-rule change, capacity increase, resume) requires an ACTIVE organization, APPROVED organizer application, and moderation CLEAR. Create remains restricted to PUBLISHED to match the existing creation contract. Restrictive actions (pause, archive, capacity decrease) remain available to authorized managers even when an event is paused, ongoing, or terminal, so they can reduce exposure. An event-level state that blocks public sales continues to block sales regardless of ticket-type ACTIVE status.

## 6. Immutable versioning and mutable sales rules

### Immutable ticket version

A version contains:

- Name
- Description
- Admission class
- Unit price in minor currency units
- Currency
- Benefits snapshot
- Transferability

A change creates a new `TicketTypeVersion`; existing versions are never edited or deleted. The ticket type's `currentVersion` pointer and denormalized catalogue fields update in the same transaction. The command must include `expectedCurrentVersion`; a stale update returns a conflict rather than overwriting a newer edit.

Existing holds keep their original version, unit price, and currency snapshots. New holds use the new current version. This behavior is required even before ticket issuance exists.

### Mutable sales rules

The following remain operational fields on `TicketType`:

- `salesStartsAt`
- `salesEndsAt`
- `minPerOrder`
- `maxPerOrder`

They apply to new holds only. Existing holds are not invalidated when sales rules change. The server validates the complete proposed sales window and per-order bounds before persistence.

## 7. Capacity adjustment invariant

The existing database check enforces:

`capacity >= issuedQuantity >= 0`

The application must additionally enforce:

`newCapacity >= issuedQuantity + activeUnexpiredHeldQuantity`

Implementation requirements:

1. Lock the TicketType row with `SELECT ... FOR UPDATE` inside a transaction. Use the same lock ordering as hold creation.
2. Read issued quantity and sum only ACTIVE holds with `expiresAt > now`.
3. Reject a reduction below issued plus active held quantity.
4. Require `expectedCapacity` to match the stored value to prevent stale concurrent edits.
5. Require a non-empty adjustment reason.
6. Persist the new capacity, audit record, and outbox event atomically.
7. Never alter `issuedQuantity` in this slice; it remains owned by future ticket issuance/fulfilment.

A capacity increase is allowed only for PUBLISHED or SALES_PAUSED events with CLEAR moderation. A capacity decrease is a risk-reducing action and may be applied in later event states if the invariant holds.

## 8. Organizer inventory and hold inspection

The existing managed catalogue response remains the inventory summary. It must report, per ticket type:

- Status and current immutable version
- Capacity
- Issued quantity
- Active unexpired held quantity
- Available quantity = capacity − issued − active unexpired holds
- Sales window and per-order limits

Add event-scoped hold inspection for active/expired/released/consumed records using opaque cursor pagination. Each row may expose hold ID, status, creation/expiry timestamps, and ticket-type/quantity/price snapshots. Do not expose buyer email, profile data, raw access tokens, or checkout secrets. The organizer does not need customer PII to understand inventory pressure.

## 9. API contract

The following routes are scoped to the event and ticket type. Existing authentication, request validation, and transactional manager authorization remain mandatory.

| Method | Route                                                                      | Purpose                                                                 |
| ------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| POST   | `/managed/events/:eventId/ticket-types/:ticketTypeId/versions`             | Create a new immutable version; requires `expectedCurrentVersion`       |
| PATCH  | `/managed/events/:eventId/ticket-types/:ticketTypeId/sales-rules`          | Update sales window and per-order limits                                |
| PATCH  | `/managed/events/:eventId/ticket-types/:ticketTypeId/status`               | Request a valid ACTIVE/PAUSED/ARCHIVED transition                       |
| POST   | `/managed/events/:eventId/ticket-types/:ticketTypeId/capacity-adjustments` | Set new capacity with `expectedCapacity` and required reason            |
| GET    | `/managed/events/:eventId/ticket-holds`                                    | Event-scoped hold inspection with status, cursor, and bounded page size |

The existing `GET /managed/events/:eventId/ticket-types` is the inventory summary; do not add a redundant summary endpoint.

## 10. Audit and outbox contract

Every successful state-changing command writes its audit and outbox records in the same database transaction as the mutation. Audit metadata includes event ID, ticket type ID, actor, operation, and relevant before/after values. Capacity adjustments include reason and the previous/new capacity. No-op retries do not emit duplicate events.

Recommended event names:

- `TicketTypeVersionCreated`
- `TicketTypeSalesRulesUpdated`
- `TicketTypeStatusChanged`
- `TicketTypeCapacityAdjusted`

Outbox payloads contain stable domain identifiers and version/state data only. They must not contain buyer PII or secrets.

## 11. Required PostgreSQL and API tests

- OWNER and ADMIN can manage; MEMBER and non-member cannot.
- Inactive organization, inactive membership, and missing organizer approval are rejected.
- A stale `expectedCurrentVersion` is rejected; concurrent version writes cannot overwrite one another.
- Old versions remain unchanged and old holds retain their original price/benefit snapshot after a new version is created.
- Sales-rule updates reject invalid ranges and do not mutate existing holds.
- All allowed and forbidden lifecycle transitions are tested; ARCHIVED cannot be reactivated.
- Pause blocks new holds but does not silently invalidate existing holds.
- Archive rejects while active unexpired holds exist.
- Capacity increase succeeds; reduction below issued plus active holds fails.
- Concurrent hold creation and capacity reduction serialize on the same TicketType row and cannot oversell.
- Stale expected capacity is rejected.
- Every successful mutation writes exactly one audit and one outbox event; rejected/no-op operations write none.
- Hold inspection is event-scoped, cursor-stable, and contains no customer PII.
- HTTP tests cover authentication, validation, authorization, response envelopes, and error codes in addition to DB integration tests.

## 12. Dependency order

1. Implement backend validators, management DB commands, service/controller/routes, and PostgreSQL/API tests.
2. Update API contract documentation and verify the latest PR head with full CI.
3. Build the organizer Ticket Catalogue UI against the merged contract.
4. Build public ticket selection and customer-owned hold status.
5. Define Commerce order/order-item and fulfilment contracts before hold consumption.
6. Only after Commerce and Payments contracts exist, implement hold consumption and ticket issuance.
7. Add transfers, QR credentials, staff authorization, check-in, and entitlements as separate dependent slices.

## 13. Non-negotiable boundaries

- A hold is not an order, payment, ticket, or admission credential.
- A browser redirect or client-side assertion is never payment evidence.
- No wallet, payment provider, checkout, revenue, settlement, or refund UI/code is added.
- No ticket is issued in this organizer-management slice.
- Ticketing admission inventory remains separate from all Vybe inventory and bookings.
- No QR/check-in interface is exposed before ticket credentials and event-scoped staff authorization exist.
