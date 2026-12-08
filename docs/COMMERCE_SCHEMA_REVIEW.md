# Commerce Prisma Schema Review

**Status:** Proposed schema blueprint; implementation and migration remain blocked pending review.  
**Baseline:** `main` at `6c0bed2f920ee098adbb464e838ec5191b0aff90`.  
**Scope:** Commerce persistence model, constraints, indexes, transaction boundaries and migration/rollback strategy. This document does not change `prisma/schema.prisma`.

## 1. Design verdict

Add a small Commerce-owned persistence boundary with five aggregates/tables:

1. `commerce_orders` — customer checkout intent and order-level totals/state.
2. `commerce_order_items` — immutable sellable-line snapshots and per-line fulfilment state.
3. `commerce_reservation_groups` — one independently reserved source-domain unit; Ticketing groups by event, Vybe groups by source hold.
4. `commerce_saga_commands` — durable, leased command queue for reserve/release/fulfil/reconcile/expire work.
5. `commerce_order_transitions` — append-only order state transition history.

Do not add a generic Commerce inventory table, duplicate Ticketing/Vybe hold rows, or foreign keys into Ticketing/Vybe-owned aggregates.

The five-table design is intentionally smaller than a generalized cart/catalog/payment platform. Payments, refunds, discounts, taxes, fees, wallets, settlement, accommodation conversion and arbitrary multi-currency are excluded.

## 2. Existing schema evidence that shapes the design

- `TicketHold` already has customer-scoped idempotency through `@@unique([userId, idempotencyKey])`; `TicketHoldLine` stores quantity, type version, `BigInt` unit amount and currency. A hold can contain multiple ticket-type lines for one event.
- `VybeInventoryHold` and `VybeTimeSlotHold` each have their own customer-scoped idempotency and expiry/status indexes. Their semantics are not interchangeable.
- `VybeBooking` already stores `priceQuoteSnapshot` and has unique `externalOrderItemReference`; this is a useful fulfilment correlation point, not permission for Commerce to write booking tables.
- `VybeStockQuote` demonstrates a server-issued quote with `BigInt` amounts, currency, request hash, immutable snapshot and expiry. Other supported Vybe source types still need equivalent quote coverage.
- `OutboxMessage` is shared and currently supports deduplication, availability, attempts and terminal processing fields. The existing worker is invitation-specific and does not provide Commerce's required lease/fencing semantics.
- `AuditLog` is generic append-only audit infrastructure. Order transitions still need a typed, queryable order history.

## 3. Proposed model contracts

The field lists below are logical Prisma fields; exact naming/mapping can be finalized during implementation. All primary keys are UUIDs with application-generated UUID defaults consistent with the existing schema. Timestamps use `Timestamptz(6)`.

### 3.1 CommerceOrder

| Field                                   | Type / rule              | Purpose                                                                                     |
| --------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------- |
| id                                      | UUID PK                  | Internal order identity                                                                     |
| publicReference                         | varchar(32), unique      | Non-sequential customer-facing reference                                                    |
| customerUserId                          | UUID FK → User, RESTRICT | Authenticated owner                                                                         |
| status                                  | CommerceOrderStatus      | Saga lifecycle                                                                              |
| idempotencyKey                          | varchar(128)             | Customer request key                                                                        |
| requestHash                             | char(64)                 | Hash of canonical request + contract version                                                |
| currency                                | char(3)                  | NGN only in first slice                                                                     |
| subtotalMinor                           | bigint nullable          | Finalized only after every source reservation has returned its authoritative price snapshot |
| totalMinor                              | bigint nullable          | Equals subtotal in first slice; null while price snapshots are incomplete                   |
| expiresAt                               | timestamptz nullable     | Earliest acquired source hold expiry                                                        |
| version                                 | integer default 1        | Optimistic state mutation guard                                                             |
| createdAt / updatedAt                   | timestamptz              | Lifecycle timestamps                                                                        |
| confirmedAt / cancelledAt / completedAt | nullable timestamptz     | Terminal/fulfilment timestamps                                                              |

Constraints and indexes:

- Unique `(customerUserId, idempotencyKey)`.
- Unique `publicReference`.
- Index `(customerUserId, createdAt DESC, id DESC)` for owner-scoped history pagination.
- Index `(status, expiresAt)` for expiry/reconciliation scans.
- Check non-null `subtotal_minor >= 0`, non-null `total_minor >= 0`, and `total_minor = subtotal_minor` in the first release. Both remain null until every order item has an authoritative price snapshot; do not show a final payable total before then.
- Check `currency = 'NGN'` in the initial release; remove only through an explicit currency expansion migration.
- The request hash must be computed server-side from canonicalized, validated input. Same key + same hash returns the original order; same key + different hash returns conflict. Do not persist raw idempotency request bodies containing unnecessary PII.

### 3.2 CommerceOrderItem

| Field                 | Type / rule                                  | Purpose                                                                |
| --------------------- | -------------------------------------------- | ---------------------------------------------------------------------- |
| id                    | UUID PK                                      | Line identity                                                          |
| orderId               | UUID FK → CommerceOrder, RESTRICT            | Parent order                                                           |
| reservationGroupId    | UUID FK → CommerceReservationGroup, RESTRICT | Group that reserves/fulfils this item                                  |
| lineNumber            | integer                                      | Stable order-local display position                                    |
| domain                | CommerceDomain                               | TICKETING or VYBE                                                      |
| sellableType          | varchar/enum                                 | Ticket type or supported Vybe source category                          |
| sourceReference       | varchar(180)                                 | Opaque Ticketing/Vybe source identifier; no cross-domain FK            |
| sourceVersion         | integer nullable                             | Immutable source version captured at quote time                        |
| titleSnapshot         | varchar(180)                                 | Customer-readable name at purchase time                                |
| itemSnapshot          | JSON                                         | Allowlisted display/terms snapshot, never private evidence             |
| quantity              | integer                                      | Positive quantity                                                      |
| pricingUnit           | varchar/enum                                 | Explicit unit basis (ticket, item, session, resource)                  |
| quoteReference        | varchar(180) nullable                        | Owning-domain quote/hold reference where available                     |
| quoteSnapshot         | JSON nullable                                | Immutable allowlisted price/terms snapshot                             |
| unitAmountMinor       | bigint nullable                              | Authoritative source amount; null until source price is resolved       |
| lineAmountMinor       | bigint nullable                              | Server-calculated unit × quantity; null until source price is resolved |
| currency              | char(3)                                      | NGN                                                                    |
| status                | CommerceOrderItemStatus                      | Reservation/fulfilment state                                           |
| createdAt / updatedAt | timestamptz                                  | Timestamps                                                             |

Constraints and indexes:

- Unique `(orderId, lineNumber)`.
- Index `(orderId, status, lineNumber)`.
- Index `(reservationGroupId, status)`.
- Check `quantity > 0`, `unit_amount_minor >= 0`, `line_amount_minor >= 0`.
- Enforce `lineAmountMinor = unitAmountMinor × quantity` in the write service and a PostgreSQL CHECK where safe for bigint overflow semantics. Once set, price/quote snapshot fields are immutable; the only permitted initial null-to-value transition is the first successful source reservation result.
- Enforce item/order currency equality in the transaction; a row-local CHECK cannot enforce this cross-table rule.
- `itemSnapshot` is a strict allowlist. No signed URLs, Cloudinary identifiers, private evidence IDs, raw legacy evidence references, secrets or unfiltered source DTOs.

### 3.3 CommerceReservationGroup

| Field                 | Type / rule                       | Purpose                                                    |
| --------------------- | --------------------------------- | ---------------------------------------------------------- |
| id                    | UUID PK                           | Reservation identity                                       |
| orderId               | UUID FK → CommerceOrder, RESTRICT | Parent order                                               |
| domain                | CommerceDomain                    | TICKETING or VYBE                                          |
| sourceType            | enum                              | EVENT, QUANTITY_POOL, CAPACITY_SESSION, EXCLUSIVE_RESOURCE |
| sourceReference       | varchar(180)                      | Opaque event/pool/occurrence/resource reference            |
| sourceHoldReference   | varchar(180) nullable             | Opaque hold ID returned by owning domain                   |
| idempotencyKey        | varchar(160), unique              | Stable source command key                                  |
| status                | CommerceReservationStatus         | Reservation/compensation state                             |
| expiresAt             | timestamptz nullable              | Exact source hold expiry                                   |
| lastErrorCode         | varchar(100) nullable             | Sanitized machine-readable failure                         |
| version               | integer default 1                 | Optimistic mutation guard                                  |
| createdAt / updatedAt | timestamptz                       | Timestamps                                                 |

Constraints and indexes:

- Unique `(orderId, domain, sourceType, sourceReference)` to prevent duplicate groups for the same source reservation in one order.
- Unique `idempotencyKey`; the key is generated from persisted Commerce identity, never from mutable client input.
- Partial unique index on `(domain, sourceHoldReference)` where `sourceHoldReference IS NOT NULL` to prevent the same external hold being attached twice.
- Index `(orderId, status)`.
- Index `(status, expiresAt)` for expiry and compensation work.
- Check valid domain/sourceType combinations: TICKETING must use EVENT; VYBE must use one of the three supported non-accommodation source types.
- No foreign key to TicketHold, VybeInventoryHold, VybeTimeSlotHold, Event, Offering or inventory rows. The owning module remains authoritative.

One Ticketing group can attach multiple Ticketing order items for the same event. Each Vybe item gets its own reservation group initially; do not merge distinct source holds just because they share a provider or offering.

### 3.4 CommerceSagaCommand

This table is Commerce's durable internal work queue, not a replacement for the shared integration-event outbox.

| Field                  | Type / rule                                           | Purpose                                            |
| ---------------------- | ----------------------------------------------------- | -------------------------------------------------- |
| id                     | UUID PK                                               | Command identity                                   |
| orderId                | UUID FK → CommerceOrder, RESTRICT                     | Owning order                                       |
| reservationGroupId     | UUID nullable FK → CommerceReservationGroup, RESTRICT | Optional group scope                               |
| commandType            | enum                                                  | RESERVE, RELEASE, FULFIL, RECONCILE, EXPIRE        |
| idempotencyKey         | varchar(180), unique                                  | Stable command identity                            |
| status                 | enum                                                  | PENDING, PROCESSING, RETRY, COMPLETED, DEAD_LETTER |
| payload                | JSON                                                  | Validated command data; no credentials             |
| resultSnapshot         | JSON nullable                                         | Minimal allowlisted domain result                  |
| attempts               | integer default 0                                     | Attempt count                                      |
| maxAttempts            | integer                                               | Bounded retry limit                                |
| availableAt            | timestamptz                                           | Retry/backoff eligibility                          |
| leaseToken             | UUID nullable                                         | Fencing token for current worker                   |
| leaseExpiresAt         | timestamptz nullable                                  | Crash recovery/reclaim boundary                    |
| lastErrorCode          | varchar(100) nullable                                 | Sanitized failure                                  |
| completedAt / failedAt | nullable timestamptz                                  | Terminal timestamps                                |
| createdAt / updatedAt  | timestamptz                                           | Timestamps                                         |

Constraints and indexes:

- Unique `idempotencyKey`.
- Claim index `(status, availableAt, createdAt)` for pending/retry work.
- Reclaim index `(status, leaseExpiresAt)` for expired processing leases.
- Index `(orderId, createdAt)` and `(reservationGroupId, status)`.
- Check `attempts >= 0`, `maxAttempts > 0`, and `attempts <= maxAttempts` if the retry implementation never increments beyond the terminal attempt.
- Claim with `FOR UPDATE SKIP LOCKED`; assign a fresh lease token and expiry. Every completion/retry update must match the current lease token so a stale worker cannot overwrite a newer worker's result.
- A crashed worker's command becomes reclaimable after lease expiry. A dead-letter command remains visible for operator action and reconciliation.
- Persist command rows in the same transaction as the state transition that requires them. Do not make correctness depend on an in-memory queue.
- Use the shared `OutboxMessage` only for integration events/notifications that must leave the Commerce transaction boundary. Do not send Commerce commands through the invitation-specific worker.

### 3.5 CommerceOrderTransition

| Field      | Type / rule                       | Purpose                             |
| ---------- | --------------------------------- | ----------------------------------- |
| id         | UUID PK                           | Transition identity                 |
| orderId    | UUID FK → CommerceOrder, RESTRICT | Order                               |
| fromStatus | CommerceOrderStatus nullable      | Null only for creation              |
| toStatus   | CommerceOrderStatus               | New state                           |
| reasonCode | varchar(100)                      | Stable machine-readable reason      |
| actorType  | varchar(40)                       | CUSTOMER, SYSTEM, OPERATOR, SERVICE |
| actorId    | varchar(180) nullable             | Opaque actor reference              |
| requestId  | varchar(100) nullable             | Correlation                         |
| metadata   | JSON                              | Safe, allowlisted transition facts  |
| occurredAt | timestamptz                       | Append-only event time              |

Indexes:

- `(orderId, occurredAt, id)` for deterministic order history.
- `(toStatus, occurredAt)` for operations reporting.
- No update/delete path in application services. State change, transition insert, command enqueue and audit/outbox writes must commit atomically.

## 4. Enum/state contract

Proposed enums:

- `CommerceDomain`: TICKETING, VYBE.
- `CommerceOrderStatus`: CREATED, RESERVING, RESERVED, FULFILMENT_PENDING, CONFIRMED, COMPENSATING, PARTIALLY_FULFILLED, FAILED, CANCELLED, EXPIRED.
- `CommerceOrderItemStatus`: PENDING_RESERVATION, RESERVED, FULFILMENT_PENDING, FULFILLED, RELEASED, FAILED.
- `CommerceReservationStatus`: PENDING, RESERVING, RESERVED, RELEASE_REQUESTED, RELEASED, CONSUMPTION_REQUESTED, CONSUMED, EXPIRED, FAILED, COMPENSATION_REQUIRED.
- `CommerceSagaCommandType`: RESERVE, RELEASE, FULFIL, RECONCILE, EXPIRE.
- `CommerceSagaCommandStatus`: PENDING, PROCESSING, RETRY, COMPLETED, DEAD_LETTER.

Do not put payment states in Commerce. `CONFIRMED` means every required item has completed trusted domain fulfilment, not merely that holds exist. A positive-value order cannot enter fulfilment while Payments is absent. `COMPENSATING` remains non-terminal until all required releases are confirmed. Partial irreversible fulfilment must remain explicitly `PARTIALLY_FULFILLED` and enter an operator/reconciliation path.

## 5. Transaction boundaries and invariants

### Order creation transaction

1. Authenticate customer; validate supported source selections and server-issued Vybe quote references. Never accept client prices, totals, currency or source versions.
2. Canonicalize the selection request and compute its SHA-256 request hash.
3. Insert CommerceOrder with null totals, order-item selection snapshots, reservation groups and initial transition. Ticketing item price fields remain null at this point; no client price is copied.
4. Insert initial RESERVE commands in the same transaction.
5. Commit before any cross-domain service call.
6. The Ticketing hold command returns authoritative `TicketHoldLine` price/version/currency snapshots; copy those into the corresponding Commerce items exactly once. Vybe commands bind to the already validated immutable quote snapshot. Finalize order totals only when all item prices are resolved and all required reservations are established. Verify NGN and integer arithmetic.

A uniqueness race on `(customerUserId, idempotencyKey)` must be resolved by reading the winner and comparing request hashes. Same hash returns the existing order; changed hash returns conflict.

### Reservation result transaction

- Persist source hold reference and exact expiry before scheduling the next state.
- Update group/item/order versions conditionally.
- Recompute order expiry as the minimum non-null expiry among active source holds.
- When all groups are reserved, transition to RESERVED.
- If one reservation fails, transition to COMPENSATING and enqueue RELEASE for every already acquired group atomically.
- A timeout is an ambiguous outcome: enqueue/execute RECONCILE using the same stable source idempotency key before issuing a second reserve command.

### Fulfilment transaction

- Only a server-side zero-total acceptance policy or trusted Payments success event can enqueue FULFIL commands.
- Ticketing's domain command must atomically consume the exact unexpired hold and issue admission credentials.
- Vybe's domain command must call the trusted booking converter with an immutable quote and Commerce item reference.
- Persist each domain result idempotently. Do not call domain services inside a long-running database transaction.
- Confirm only after all required items are fulfilled. If some irreversible fulfilment succeeded and another fails, use PARTIALLY_FULFILLED and explicit recovery; do not claim atomic rollback.

## 6. Index, constraint and migration notes

Prisma schema declarations do not express every required PostgreSQL invariant. The migration must include reviewed SQL for:

- Non-negative monetary and positive quantity checks.
- Initial NGN-only check.
- Valid domain/source-type combinations.
- Partial unique index for non-null external hold references.
- Any cross-field/overflow-safe line-total constraint approved after checking PostgreSQL numeric semantics.

Do not add a broad JSON index to snapshots/payloads; queryable operational state belongs in typed columns. Keep JSON only for immutable, allowlisted display/quote/command snapshots.

Avoid redundant indexes already covered by unique constraints. Validate every index against the actual query plan and pagination order. Use deterministic cursor ordering (timestamp + UUID).

## 7. Migration and rollback plan

### Forward migration

1. Add only Commerce enums and the five Commerce-owned tables; no existing domain table alterations in this first migration.
2. Add all unique constraints, check constraints, and query indexes in the same migration.
3. Use additive DDL; no data backfill is required because Commerce has no existing orders.
4. Generate Prisma client and validate schema.
5. Run migration against an empty PostgreSQL test database and a database at the current migration baseline.
6. Add PostgreSQL integration tests for idempotency races, duplicate source-hold attachment, lease fencing/reclaim, state-transition atomicity, retry bounds, expiry ordering and rollback after injected failures.
7. Deploy code only after migration has been applied through the repository's normal migration process.

### Rollback

- Before any Commerce order data exists, rollback may drop the five Commerce tables and Commerce enums in reverse dependency order.
- Once orders exist, do not automatically drop tables or delete saga history. Roll back application code while retaining additive schema; perform an explicit data-retention/export and operator-approved cleanup plan if destructive rollback is ever required.
- Never roll back Ticketing/Vybe inventory or hold state as part of a Commerce schema rollback.

## 8. Blocking decisions before schema implementation

1. Confirm that five tables are acceptable and that the Commerce-specific command queue is preferred over extending the invitation worker/shared outbox with lease semantics.
2. Confirm whether the initial customer-facing order history needs a public reference only or a separately scoped public order lookup token. Default: authenticated owner-only access; no bearer lookup token.
3. Confirm quote semantics: Vybe quote references are server-issued, customer-bound, immutable and revalidated at order creation. Ticketing currently snapshots authoritative price on `TicketHoldLine`; Commerce should copy that source result after the hold is acquired. The browser submits references/selections, never money.
4. Confirm that order totals may remain null while source reservations/prices are being acquired, and become immutable once every item price is resolved. This prevents showing an invented or stale total.
5. Confirm order status transition rules and the partial-fulfilment operator path. The schema cannot compensate for an undefined business policy.

**No schema code, migration, API or runtime implementation is included in this review.**
