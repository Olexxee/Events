# Work To Do — Events Platform

Updated: 2026-12-02

This is the implementation queue, not a statement that listed capabilities already exist. Keep work dependency-ordered and update this file as items are merged.

## Active: Ticketing inventory hardening

- [ ] Bind hold idempotency to event, normalized checkout reference, and exact ticket-type quantities.
- [ ] Make ACTIVE-to-terminal hold release conditional so audit/outbox records are emitted once.
- [ ] Enforce the latest event schedule end in public ticket catalogue reads.
- [ ] Separate organizer authorization from ticket-creation lifecycle restrictions; retain organizer catalogue reads during SALES_PAUSED and ONGOING.
- [ ] Add PostgreSQL regression coverage for each invariant.
- [ ] Verify exact-head CI, merge only when green, then perform production smoke tests.

## Next: Organizer Ticketing

- [ ] Ticket-type immutable version updates.
- [ ] Pause, resume, and archive ticket types.
- [ ] Audited capacity adjustments; reject reductions below issued quantity plus active holds.
- [ ] Inventory summary and organizer hold inspection.
- [ ] Organizer ticket catalogue frontend.

## Next: Customer ticket selection

- [ ] Public ticket selection UI using server-authoritative availability and access eligibility.
- [ ] User-scoped hold inspection and expiry/release states.
- [ ] No order/payment UI until Commerce contracts are approved.

## Integration boundary: Ticketing, Commerce, and Vybe

- [ ] Define order/order-item and fulfilment contracts before hold consumption.
- [ ] Preserve separate Ticketing admission inventory and Vybe service inventory.
- [ ] Model mixed baskets as a saga with compensating reservation releases, not a cross-module database transaction.
- [ ] Defer payment provider integration until the separate Payments system is ready.
- [ ] Do not issue tickets or expose QR/check-in until verified fulfilment and event-scoped staff authorization exist.
