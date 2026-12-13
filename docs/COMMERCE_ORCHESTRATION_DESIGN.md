# Commerce — Order and Reservation Orchestration Design

**Status:** Cross-module audit complete; design gate before schema/migrations  
**Domains:** Commerce, Ticketing, Vybe, Payments, Finance  
**Current implementation scope:** Order and reservation orchestration only. Payment provider integration remains deferred.

## 1. Executive finding

There is no Commerce module, order aggregate, order-item model, checkout session, or reservation coordinator in the Events backend today.

The platform has domain-owned inventory primitives:

- **Ticketing:** multi-line, event-scoped ten-minute holds. Hold lines snapshot ticket type version, quantity, unit price and currency. `TicketHoldStatus.CONSUMED` exists in the enum, but there is no hold-consumption service, issued-ticket model, or ticket credential lifecycle.
- **Vybe:** quantity-pool and time-slot capacity/exclusive holds. An internal hold-to-booking conversion service exists for `QUANTITY_POOL`, `CAPACITY_SESSION`, and `EXCLUSIVE_RESOURCE`. `VybeBooking.externalOrderItemReference` is unique, and conversion requires a trusted `VybeBookingConfirmationVerifier`.
- **Vybe accommodation:** room-night holds and availability exist, but accommodation is not supported by the current booking conversion source types. It must not be routed through the existing converter.
- **Outbox:** a transaction-aware generic enqueue helper exists. The current worker is invitation-specific: it claims only `EventInvitationIssued`. It is not a general Commerce saga consumer.

The public ticket page is currently a selection preview only. It does not create holds. This is correct until Commerce can coordinate reservations and a complete fulfilment path exists.

## 2. Domain ownership — non-negotiable

| Concern                                                                             | Owner                    | Commerce interaction                                                            |
| ----------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------- |
| Customer order, order items, checkout coordination, reservation saga                | Commerce                 | Owns these records and the cross-domain workflow                                |
| Ticket types, admission inventory, ticket holds, ticket issuance and admission      | Ticketing                | Commerce calls Ticketing service contracts and stores opaque hold references    |
| Vybe offerings, category-specific inventory, holds, bookings and service fulfilment | Vybe                     | Commerce calls Vybe service contracts and stores opaque hold/booking references |
| Payment collection, payment verification and refund execution                       | Separate Payments system | Trusted server-to-server result/event only; no browser assertion                |
| Ledger, reconciliation, commissions, settlement and payouts                         | Finance                  | Consumes approved financial events; no Commerce balance table                   |

Commerce must not read or mutate Ticketing/Vybe persistence tables directly. Ticketing and Vybe must not import Commerce database code. Each module owns its transaction, audit records, inventory invariants and outbox events.

## 3. Proposed Commerce aggregate

### CommerceOrder

One customer checkout intent and its resulting commercial commitment.

Proposed fields:

- Internal ID, public reference, customer user ID.
- Customer-scoped idempotency key and canonical request hash.
- Order status and optimistic concurrency version.
- Currency and immutable total in minor units.
- Expiry time, created/updated timestamps, cancellation reason/actor where applicable.
- No card data, provider credentials, mutable wallet balance, or payment-provider status fields.

### CommerceOrderItem

One customer-selected sellable line.

Proposed fields:

- Order ID and item ID.
- Owning domain: `TICKETING` or `VYBE`.
- Domain-specific item kind and opaque source entity/version reference.
- Immutable title, category, description/benefit, location/session, quantity, pricing basis, policy/terms and other customer-facing snapshot.
- Unit amount, line amount in minor units, and ISO currency.
- Reservation group reference and fulfilment state.

For a Ticketing reservation containing multiple ticket types, create one order item per ticket type and link those items to one event-scoped reservation group. For a Vybe hold, one reservation group normally maps to one held offering/occurrence/resource and one order item.

### CommerceReservation

A durable record of one reservation command to one owning domain.

Proposed fields:

- Order ID, domain, reservation group ID, stable idempotency key.
- Domain aggregate reference (event ID, offering ID or occurrence ID).
- Opaque source hold ID and exact source expiry once acquired.
- Reservation state, safe last-error code, attempt count and timestamps.
- No cross-domain database foreign key. Use the domain plus opaque hold reference and enforce uniqueness in Commerce.

The reservation group is the unit of saga compensation. Order items link to it; domain holds remain owned by their source module.

## 4. State machines

### Order status

Recommended states:

- `CREATED`: order and immutable item snapshots persisted.
- `RESERVING`: Commerce is acquiring domain reservations.
- `RESERVED`: every required reservation is active and recorded.
- `FULFILMENT_PENDING`: a verified free-order acceptance or trusted payment-success event makes fulfilment eligible.
- `CONFIRMED`: all required domain fulfilment results are confirmed.
- `COMPENSATING`: one or more reservations must be released after a failed/abandoned saga.
- `PARTIALLY_FULFILLED`: an irreversible domain fulfilment succeeded while another failed; requires an explicit exception/reconciliation path.
- `FAILED`, `CANCELLED`, `EXPIRED`: terminal outcomes after the required cleanup/compensation is complete.

Do not add `PAID`, `PAYMENT_FAILED`, or `REFUNDED` as Commerce order states. Payment status and refund execution belong to Payments. A paid order remains `RESERVED` until a trusted payment result makes fulfilment eligible.

### Order-item status

- `PENDING_RESERVATION`
- `RESERVED`
- `FULFILMENT_PENDING`
- `FULFILLED`
- `RELEASED`
- `FAILED`

### Reservation status

- `PENDING`
- `RESERVING`
- `RESERVED`
- `RELEASE_REQUESTED`
- `RELEASED`
- `CONSUMPTION_REQUESTED`
- `CONSUMED`
- `EXPIRED`
- `FAILED`
- `COMPENSATION_REQUIRED`

All transitions require an authorized server-side command, optimistic/concurrency protection where needed, an audit record, and a durable outbox message in the same Commerce transaction.

## 5. Reservation saga

A mixed Ticketing + Vybe basket is not one cross-module database transaction. It is a durable saga.

1. **Create order:** validate the customer and selected source items; persist the order intent, item selection snapshots, reservation groups and idempotency request hash. Do not accept client prices. Ticketing's authoritative line price is copied from the created hold response; Vybe requires a validated server-issued quote snapshot. Set `CREATED`.
2. **Start reservation:** transition to `RESERVING` and enqueue one command per reservation group.
3. **Acquire reservations:** call each domain's service contract outside the Commerce database transaction. Persist each returned hold reference, exact expiry and authoritative source snapshot immediately. Copy Ticketing `TicketHoldLine` amount/version/currency into its order items; bind Vybe items to their immutable quote snapshots.
4. **All reservations succeed:** verify every item has a resolved authoritative price snapshot, compute totals with integer arithmetic, transition the order to `RESERVED`, and set order expiry to the earliest acquired hold expiry. Until then, totals are unresolved and must not be presented as final.
5. **Any reservation fails:** transition to `COMPENSATING`; enqueue release commands for every successfully acquired reservation. Do not report success while compensation is pending.
6. **Compensation succeeds:** mark the order `FAILED` or `CANCELLED`. If a release cannot be confirmed, keep `COMPENSATION_REQUIRED` and retry; never silently discard the source hold reference.
7. **Order expires:** enqueue release for every still-active reservation. Domain expiry remains synchronously enforced by each inventory owner.
8. **Fulfilment becomes eligible:** only a trusted zero-value order acceptance or trusted Payments success event can move the order to `FULFILMENT_PENDING`.
9. **Fulfil each item:** call Ticketing or Vybe fulfilment contracts. Record each result idempotently. Confirm the order only when all required items are fulfilled.
10. **Partial fulfilment:** do not pretend the basket was atomic. Use an explicit exception state and the approved cancellation/refund/compensation policy.

Reservation commands and compensations must be retryable after process crashes. An in-memory Promise chain or one HTTP request that reserves three domains is not a saga.

## 6. Domain adapters and source contracts

### Ticketing adapter

- Group ticket lines by event; one Ticketing hold can contain multiple ticket types for that event.
- Pass a stable Commerce reservation reference as `checkoutReference` and a stable reservation idempotency key to the Ticketing hold service.
- Persist the returned `TicketHold.id`, expiry, and line snapshots.
- Ticketing must later expose an idempotent internal consume/issue contract that checks the exact hold, reservation reference, status and expiry, transitions it to `CONSUMED`, and creates issued ticket credentials in the same transaction.
- The current Ticketing API has no consume/issue implementation. Do not expose a customer reserve/checkout action until this contract exists.

### Vybe adapter

- Preserve the current source types: `QUANTITY_POOL`, `CAPACITY_SESSION`, `EXCLUSIVE_RESOURCE`.
- Keep quantity, capacity and exclusive-resource holds distinct; do not flatten them into one generic inventory table.
- Store source hold references as opaque Commerce reservation references.
- Use the existing internal `confirmVybeBookingFromHold` service only after the trusted confirmation contract is wired.
- Implement a Commerce-side `VybeBookingConfirmationVerifier` adapter only after Commerce/Payments server identity, order-item reference, idempotency and verification evidence are defined.
- The current `VybeBooking.externalOrderItemReference` unique field is the natural durable link to the corresponding Commerce order item.
- Accommodation room-night holds are excluded until a separate accommodation booking conversion design covers multi-night allocation and cancellation semantics.

### Vybe quote gap

Vybe offering price is stored in the immutable published offering version's JSON content. Quantity-pool and time-slot holds capture offering version, but do not currently persist a complete price quote. Commerce must not trust the browser's displayed subtotal.

Before a supported Vybe item can enter a Commerce order, its adapter must return a server-issued immutable quote snapshot containing amount in minor units, currency, pricing unit, quantity, source/offering version and expiry. The existing food/beverage stock quote is a useful implementation precedent, not proof that quantity-pool, capacity-session and exclusive-resource flows already satisfy this contract. Ticketing already captures unit price and currency on each hold line. Taxes, platform fees and discounts remain out of scope until their policy is separately approved.

## 7. Pricing, currency and idempotency

- The customer subtotal is an estimate only. Commerce obtains all prices from owning-domain quote/hold contracts.
- Snapshot unit price, currency, pricing unit, quantity, line total and relevant domain version when the order is created.
- For the first Commerce release, allow NGN only and reject other currencies. Still persist currency on every quote/line and reject mixed-currency baskets; do not silently convert.
- Use integer minor units internally (`BigInt` where appropriate) and decimal integer strings at JSON/service boundaries. No floating-point money arithmetic.
- Do not invent taxes, platform fees, discounts or settlement calculations.
- `POST /orders` must be idempotent per customer. Same key + same canonical request returns the same order; same key + changed payload returns a conflict.
- Every reservation group has a stable idempotency key derived from its persisted Commerce identity. Retries must not create a second hold.
- Domain adapters return the original reservation result on replay.
- Payment event IDs and order-item references must be unique/idempotent when the Payments integration is added.

## 8. Outbox and worker design

The shared `enqueueOutboxMessage` helper can persist domain messages in a caller's transaction. However, the current `outbox.worker.ts` claims only `EventInvitationIssued` and validates invitation-email payloads. It is not a generic event bus.

Commerce must have a dedicated typed consumer/worker (or a reviewed event-consumer registry) with:

- Event-type-specific payload validation.
- `FOR UPDATE SKIP LOCKED` claiming and a lease/retry policy.
- Safe error codes; no secrets or payment credentials in logs.
- Idempotent processing and durable retry/terminal failure state.
- Separate reservation and compensation handlers.
- Reconciliation for ambiguous outcomes where a domain may have acquired a hold but Commerce did not receive the response.

Do not broaden the invitation worker by adding unrelated unvalidated event payloads to it.

## 8.1 Ticketing hold expiry and Commerce reconciliation

The current Ticketing–Commerce implementation uses a dedicated expiry path; it does not broaden the invitation email worker.

1. Ticketing's bounded expiry sweep selects due ACTIVE holds with FOR UPDATE SKIP LOCKED, changes each hold to EXPIRED, and writes its system audit record plus a deduplicated TicketHoldExpired outbox event in the same transaction.
2. The Commerce expiry consumer validates that event and resolves its checkoutReference and eventId to the owning Commerce order and event reservation group. It never queries Ticketing tables.
3. The consumer marks the expired reservation group terminal, transitions an active order into COMPENSATING, cancels reserve commands that have not started, and creates durable customer-scoped RELEASE commands for every other still-reserved event group.
4. The existing Commerce reservation worker executes those releases through Ticketing's releaseHold(holdId, customerUserId) service contract. A consumed hold is never released.
5. The order reaches EXPIRED only after all reservation groups are terminal and no reserve/release command remains active. If release compensation dead-letters, the order remains unresolved rather than being falsely marked expired.
6. Ticketing expiry is bounded and independently scheduled. Commerce event consumption and reservation command processing share COMMERCE_RESERVATION_WORKER_ENABLED, which remains false by default until target-environment verification.

The existing event/user indexes do not efficiently support a global expiry scan, so this slice adds a composite TicketHold status/expiry index through a Prisma migration. The event outbox row remains pending when its Commerce reservation group is temporarily unavailable and is retried with a bounded retry count.

## 9. API surface — proposed, not yet implemented

Customer-facing:

- `POST /api/v1/orders`: create an order intent with customer idempotency key and selected items.
- `GET /api/v1/orders/:orderId`: owner-scoped order and item/reservation status.
- `POST /api/v1/orders/:orderId/cancel`: request cancellation/compensation under the order policy.

Internal/service-to-service:

- Reservation command and result contracts for Ticketing and Vybe.
- Trusted free-order acceptance contract.
- Future trusted Payments success/failure/late-payment events.
- Domain fulfilment commands and results.

Never expose a browser-callable `confirmPaid`, `consumeHold`, or `confirmBooking` endpoint.

## 10. Explicit exclusions

- No payment provider, card collection, wallet, ledger, reconciliation, commission, settlement or payout implementation in the first Commerce slice.
- No direct writes to Ticketing or Vybe tables.
- No ticket issuance until Ticketing's consume/issue contract exists.
- No Vybe booking confirmation until the trusted verifier adapter exists.
- No accommodation booking conversion in the first slice.
- No public reservation/checkout button while the order and fulfilment saga is incomplete.

## 11. Approved contract decisions and unresolved gates

The audit and decisions are recorded in `docs/COMMERCE_CONTRACT_REVIEW.md`. The following are implementation gates, not optional refinements:

- Cross-module money is decimal integer text at JSON boundaries; internal arithmetic is integer-only. NGN is the only initially accepted currency.
- A Ticketing event reservation group may contain multiple ticket-type lines. Ticketing must atomically consume the exact unexpired hold and create issued admission records, idempotently keyed by Commerce order-item/reservation identity. `CONSUMED` alone is not ticket issuance.
- Vybe booking fulfilment remains limited to the existing `QUANTITY_POOL`, `CAPACITY_SESSION` and `EXCLUSIVE_RESOURCE` converter types. Each adapter needs a server-issued immutable quote and a trusted confirmation verifier. Accommodation remains excluded.
- Commerce requires its own typed outbox worker and durable saga/reconciliation. The invitation worker remains invitation-specific.
- Customer authentication is not internal service authentication. Define service identity, authorization scope, replay protection and payload signing/verification before wiring internal fulfilment.
- Free-order acceptance must be a server-side Commerce policy decision for zero-total orders. Positive-value orders cannot be confirmed until a trusted Payments result exists.

## 12. Dependency-ordered implementation plan

1. **Contract review:** approve the order, item, reservation-group, state and adapter contracts in this document and `docs/COMMERCE_CONTRACT_REVIEW.md`.
2. **Schema review:** design Prisma models, unique constraints, indexes, migration and rollback plan separately before applying a migration.
3. **Commerce core:** order/idempotency service, immutable item snapshots, owner-scoped reads and audit.
4. **Reservation saga:** durable outbox commands, domain adapters, expiry, compensation and reconciliation.
5. **Ticketing fulfilment:** idempotent hold consumption and ticket issuance with PostgreSQL concurrency tests.
6. **Vybe fulfilment:** server-side quote snapshot and trusted booking verifier adapter for the already-supported non-accommodation source types.
7. **Free-order path:** verify zero-value order acceptance and fulfilment without a payment provider.
8. **Customer checkout UI:** only after the complete reserve → order → fulfilment result contract works end to end.
9. **Payments integration last:** separate provider adapter, verified server events, late-payment compensation and refund execution boundary.
