# Work To Do — Events Platform

Updated: 2026-12-02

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
- [ ] Run production smoke tests after deployment; verify the actual deployed backend/frontend commits and organizer API journey before marking production verification complete.

## Active next slice: Public ticket catalogue and selection preview

- [ ] Add the ticket-options panel to public event details using the guest-readable catalogue endpoint.
- [ ] Allow anonymous browsing only for PUBLIC + OPEN events; prompt restricted-event visitors to sign in and satisfy access requirements.
- [ ] Show server-authoritative price, availability, per-order limits, sales eligibility, and sold-out state.
- [ ] Allow local quantity selection and an exact NGN subtotal preview using minor-unit arithmetic.
- [ ] Clearly state that reservation, checkout, and payment are not available yet.
- [ ] Do not create ticket holds from this UI until the Commerce order/hold-consumption contract exists.
- [ ] Cover guest, authenticated, restricted-access, empty, sold-out, and API-error states.

## Next: Commerce and fulfilment boundary

- [ ] Define order/order-item and fulfilment contracts before hold consumption.
- [ ] Bind holds to a durable checkout/order reference and define expiry, consumption, compensation, and reconciliation behavior.
- [ ] Preserve separate Ticketing admission inventory and Vybe service inventory.
- [ ] Model mixed baskets as a saga with compensating reservation releases, not a cross-module database transaction.
- [ ] Defer payment provider integration until the separate Payments system is ready.
- [ ] Do not issue tickets or expose QR/check-in until verified fulfilment and event-scoped staff authorization exist.
