# Work To Do — Events Platform

Updated: 2026-12-02

This is the implementation queue, not a statement that listed capabilities already exist. Keep work dependency-ordered and update this file as items are merged.

## Completed: Ticketing inventory hardening

- [x] Bind hold idempotency to event, checkout reference, and exact ticket-type quantities.
- [x] Make ACTIVE-to-terminal hold release conditional so audit/outbox records are emitted once.
- [x] Enforce the latest event schedule end in public ticket catalogue reads.
- [x] Separate organizer authorization from ticket-creation lifecycle restrictions; retain organizer catalogue reads during SALES_PAUSED and ONGOING.
- [x] Add PostgreSQL regression coverage for the hold-lifecycle invariants.
- [x] Merge PR #70 after exact-head CI passed: [PR #70](https://github.com/Olexxee/Events/pull/70), [CI run #624](https://github.com/Olexxee/Events/actions/runs/46970041538).
- [ ] Run production smoke tests after deployment; verify actual deployed commit before marking this complete.

## Active next slice: Organizer Ticketing API

Design contract: [Ticketing Organizer Management](TICKETING_ORGANIZER_MANAGEMENT_DESIGN.md).

- [ ] Add immutable ticket-type version updates with expected-current-version conflict protection.
- [ ] Add sales-window and per-order-rule updates.
- [ ] Add ACTIVE/PAUSED/ARCHIVED lifecycle commands; ARCHIVED is terminal.
- [ ] Add audited capacity adjustments with expected-capacity protection and the invariant: capacity >= issued quantity + active unexpired holds.
- [ ] Add event-scoped, cursor-paginated organizer hold inspection without buyer PII.
- [ ] Keep the existing managed catalogue response as the inventory summary: capacity, issued, held, available, status, version and sales rules.
- [ ] Add PostgreSQL concurrency and HTTP contract tests for authorization, validation, state transitions, audit/outbox and inventory invariants.
- [ ] Update the ticketing audit and API docs as implementation merges.

## Next: Organizer Ticket Catalogue frontend

- [ ] Replace the organizer Ticketing placeholder with an event-scoped catalogue workspace.
- [ ] Create and version ticket types with clear immutable-version history.
- [ ] Manage sales windows, per-order limits, status and audited capacity adjustments.
- [ ] Display capacity, issued, held and available quantities as separate values.
- [ ] Show active/expired/released hold operations without exposing customer PII.
- [ ] Include loading, empty, error, retry, stale-data and permission-denied states.
- [ ] Do not show revenue, paid counts, orders, refunds or payment status until those systems exist.

## Next: Customer ticket selection

- [ ] Build public ticket selection using server-authoritative availability and access eligibility.
- [ ] Add customer-owned hold inspection and expiry/release states.
- [ ] Keep ticket selection and inventory holds separate from order/payment UI.
- [ ] No order/payment UI until Commerce contracts are approved.

## Integration boundary: Ticketing, Commerce, and Vybe

- [ ] Define order/order-item and fulfilment contracts before hold consumption.
- [ ] Preserve separate Ticketing admission inventory and Vybe service inventory.
- [ ] Model mixed baskets as a saga with compensating reservation releases, not a cross-module database transaction.
- [ ] Defer payment provider integration until the separate Payments system is ready.
- [ ] Do not issue tickets or expose QR/check-in until verified fulfilment and event-scoped staff authorization exist.
