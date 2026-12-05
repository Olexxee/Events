# Commerce Contract Review

**Status:** Audited; proposed interface decisions documented; schema work is blocked pending explicit contract approval.  
**Repository baseline:** `main` at `9bdc7d53ba3b3e9eabf3c33e27978433859e7140` (2026-12-05).  
**Scope:** Backend Ticketing, Vybe booking/inventory, outbox and Commerce boundaries. No schema or runtime code changes are authorized by this review.

## Executive decision

Commerce should be a durable order-and-saga coordinator, not a new inventory owner and not a payment processor. The architecture in `COMMERCE_ORCHESTRATION_DESIGN.md` is directionally sound, but schema implementation must wait for the interface gates below. The current backend has no Commerce order aggregate, order-item model, checkout coordinator or cross-domain reservation saga.

## Audited implementation surfaces

- `prisma/schema.prisma`: existing Ticketing holds/hold lines, Vybe inventory/booking aggregates, outbox and uniqueness boundaries.
- `src/modules/ticketing/ticketing.db.ts`, `ticketing.service.ts`, `ticketing.routes.ts`: Ticketing hold creation, ownership and public API boundary.
- `src/modules/vybe-inventory/vybe-commercial.db.ts`, `vybe-reservations.db.ts`: quote, inventory and reservation foundations.
- `src/modules/vybe-bookings/vybe-bookings.db.ts`, `vybe-bookings.contracts.ts`: hold-to-booking conversion and trusted verifier port.
- `src/shared/outbox/outbox.repository.ts`, `outbox.worker.ts`: transaction-aware enqueue helper and invitation-specific worker.
- `src/modules/vybe-accommodation/vybe-accommodation.holds.db.ts`: room-night hold boundary.
- Existing Ticketing, Vybe booking, inventory and outbox integration tests.

## Confirmed capabilities and gaps

### Ticketing

- One Ticketing hold can contain multiple ticket-type lines for a single event.
- Hold lines snapshot ticket type version, quantity, unit price and currency; holds are customer-scoped and idempotent.
- `TicketHoldStatus.CONSUMED` exists, but there is no consume-and-issue service or issued-admission credential aggregate/lifecycle.
- Therefore, a Commerce order cannot be marked fulfilled merely because a hold is marked consumed.

**Required contract:** one reservation group per event; stable Commerce reservation reference; idempotent internal command that verifies ownership/reference/status/expiry, consumes the hold and creates issued admission records in one Ticketing transaction. Retries return the same issuance result.

### Vybe

- Existing booking conversion supports `QUANTITY_POOL`, `CAPACITY_SESSION` and `EXCLUSIVE_RESOURCE`.
- Conversion is gated by the trusted `VybeBookingConfirmationVerifier`; the booking's unique `externalOrderItemReference` is a suitable durable link to a Commerce item.
- Accommodation room-night holds are not a supported converter source and are excluded from initial Commerce.
- Food/beverage stock has a server-issued commercial quote snapshot. That does not establish quote coverage for every supported booking source type.
- The verifier contract currently represents `amountMinor` as a JavaScript number, creating avoidable precision and serialization risk across module boundaries.

**Required contract:** each supported Vybe adapter returns a server-issued immutable quote snapshot with integer-minor-unit amount, currency, pricing basis, quantity, source version and expiry. Money crosses JSON/service boundaries as decimal integer strings. Trusted confirmation must validate the Commerce service identity, order-item reference, exact quote and idempotency key.

### Outbox and saga processing

- `enqueueOutboxMessage` can write a message inside the caller's database transaction.
- The existing worker claims and validates `EventInvitationIssued`; it is not a general typed Commerce worker.
- Cross-domain reservations cannot share one database transaction.

**Required contract:** a dedicated Commerce worker (or reviewed typed consumer registry), payload validation by command type, durable retries, bounded attempts, leases/reclaim after interruption, idempotent domain commands, compensation handlers, ambiguous-outcome reconciliation and operator-visible terminal failures. Do not broaden the invitation worker with untyped Commerce payloads.

## Approved architectural constraints for schema design

1. One `CommerceOrder` represents one customer checkout; one `CommerceOrderItem` represents one selected sellable line.
2. One reservation group represents one independent source-domain reservation. Ticketing groups lines by event; Vybe groups by its source hold.
3. Commerce owns order snapshots, reservation orchestration and saga state. Ticketing/Vybe retain inventory, holds, booking and fulfilment ownership.
4. No cross-module database foreign keys and no direct Commerce writes to Ticketing/Vybe tables. Store opaque source references and call domain contracts.
5. Initial currency is NGN only. Store currency explicitly and reject mixed/unsupported currencies. Use integer minor units; use decimal integer strings at JSON boundaries. No floats.
6. No taxes, discounts, platform fees, FX, ledger, wallet or settlement in the first slice.
7. Zero-total orders may use a server-side free-order acceptance policy. A positive-value order must remain unfulfilled until a trusted Payments success event exists. Payments integration remains last.
8. A reservation is not fulfilment. Order confirmation requires every required domain fulfilment result.
9. Persist order intent and immutable snapshots before domain calls. Persist each acquired hold immediately. Compensate successful reservations if a sibling reservation fails. Keep unresolved compensation durable and visible.
10. Order expiry cannot exceed the earliest source hold expiry. Ambiguous timeout outcomes must be reconciled; never assume the source command failed.
11. Customer session credentials must never authorize internal consume/confirm commands. Define service identity, authorization scope, replay protection and payload integrity before wiring adapters.
12. Customer-facing DTOs must not expose private evidence IDs, Cloudinary IDs, signed/private URLs or raw legacy evidence references.

## State and failure semantics that must be preserved

- Reservation success and fulfilment success are distinct states.
- `COMPENSATING` remains active until required releases are confirmed.
- Partial irreversible fulfilment requires an explicit `PARTIALLY_FULFILLED` exception/reconciliation path; do not claim atomic basket fulfilment.
- Late fulfilment after source-hold expiry requires a defined rejection/reconciliation policy.
- Cancellation is a saga request, not a direct mutation of source-domain inventory.
- Stable idempotency keys are required for order creation, each reservation group, fulfilment and compensation. Same key with a different canonical request must conflict.

## Dependency-ordered gates

1. Approve the contract decisions and state transitions in this review and `COMMERCE_ORCHESTRATION_DESIGN.md`.
2. Review Prisma models, constraints, indexes, transaction boundaries and rollback plan as a separate design artifact. No migration before that review.
3. Implement Commerce order/idempotency core and immutable snapshots.
4. Implement durable reservation saga, typed worker, compensation, expiry and reconciliation.
5. Implement Ticketing consume-and-issue contract with concurrency/idempotency tests.
6. Implement Vybe quote snapshots and trusted adapters for the supported non-accommodation source types.
7. Complete the zero-total end-to-end free-order path.
8. Build customer checkout UI only after backend reserve-to-fulfilment works end to end.
9. Add Payments provider integration last.

## Explicitly not approved in this review

- Creating Commerce Prisma tables or applying migrations.
- Exposing a customer-facing reserve/checkout/confirm-paid endpoint.
- Treating `CONSUMED` as proof of ticket issuance.
- Using browser totals or browser assertions as price/payment authority.
- Routing accommodation room-night holds through the existing Vybe booking converter.
- Treating the invitation outbox worker as a generic saga worker.
