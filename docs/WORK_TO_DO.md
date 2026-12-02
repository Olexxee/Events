# Work To Do — Events Platform

Updated: 2026-12-02

This is the implementation queue, not a statement that listed capabilities already exist. Keep work dependency-ordered and update this file as items are merged.

## Completed: Ticketing inventory and organizer API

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
- [ ] Run production smoke tests after deployment; verify the actual deployed commit and organizer API journey before marking production verification complete.

## Active next slice: Organizer Ticket Catalogue frontend

- [ ] Replace the organizer Ticketing placeholder with an event-scoped catalogue workspace.
- [ ] Add typed frontend API clients for ticket types, immutable versions, sales rules, lifecycle, capacity adjustments, and hold inspection.
- [ ] Create and version ticket types with clear immutable-version history and expected-version conflict recovery.
- [ ] Manage sales windows, per-order limits, status, and audited capacity adjustments with required reasons.
- [ ] Display capacity, issued, held, and available quantities as separate values.
- [ ] Show active/expired/released hold operations without exposing customer PII.
- [ ] Include loading, empty, error, retry, stale-data, permission-denied, and conflict states.
- [ ] Do not show revenue, paid counts, orders, refunds, or payment status until those systems exist.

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
