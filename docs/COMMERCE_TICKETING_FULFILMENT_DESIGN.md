# Commerce → Ticketing Fulfilment Contract

**Status:** Design gate for the first end-to-end ticket fulfilment release.  
**Baseline:** `main` after PR #118 (guarded dead-letter release recovery).  
**Scope:** Explicit zero-value acceptance, durable Commerce fulfilment commands, Ticketing issuance adapter, and customer ticket retrieval. Positive-value payment processing, refunds, transfers, scanner/check-in, and Vybe fulfilment remain separate phases.

## 1. Current implementation audit

The following foundations already exist:

- Commerce persists customer orders, immutable item snapshots, event-scoped reservation groups, and durable RESERVE/RELEASE saga commands.
- Commerce reservations create Ticketing holds through the Ticketing service contract. Each hold contains the authoritative price/version/quantity snapshot.
- Ticketing implements `consumeAndIssueTicketHold`: it locks a hold, validates its customer/order/reservation references and exact line mapping, increments issued inventory, creates one IssuedTicket per unit, and commits the hold transition, audit and outbox in one transaction.
- Ticketing credential signing uses versioned HMAC keys and can deterministically regenerate a credential from the ticket identity.
- Commerce has no FULFIL command processor or explicit free-order acceptance path. Its current worker only claims RESERVE and RELEASE.
- There is no Payments success contract or customer ticket retrieval endpoint in the current slice.
- The issuance function currently does not recheck event admission eligibility or active customer status at the point of consumption. This must be corrected before Commerce invokes it.
- The existing ticketing issuance design document must be treated as an as-built implementation record, not as a list of missing schema/runtime features.

## 2. Domain ownership

- **Commerce** owns order totals, order/customer authorization, free-order acceptance, payment eligibility, fulfilment commands, saga state and order confirmation.
- **Ticketing** owns holds, hold consumption, issued tickets, immutable ticket snapshots, credential generation/verification and ticket retrieval.
- **Payments** remains a separate future system. Commerce may accept a positive-value payment result only through a trusted, authenticated server-to-server contract/event. No browser-supplied payment status, receipt URL, transaction reference, or `paid=true` flag is evidence.
- Commerce must call exported Ticketing service functions. It must not read or write Ticketing tables directly. Ticketing must not import Commerce persistence code.
- Do not expose the internal consume-and-issue operation as a public customer endpoint.

## 3. Eligibility gates

### 3.1 Zero-value order (first supported path)

A customer must explicitly accept a free order after all reservations are acquired.

The server must, inside a transaction that locks the Commerce order:

1. Authenticate the customer and verify ownership of the order.
2. Require order status `RESERVED`.
3. Require every order item to be `RESERVED`, have a non-null authoritative amount, and use the order currency.
4. Recompute the total from persisted `lineAmountMinor` values using integer arithmetic. Do not trust a client total or a previously serialized DTO.
5. Require the recomputed total and persisted `totalMinor` to equal exactly zero.
6. Require every reservation group to be Ticketing-owned, `RESERVED`, have a source hold reference and an unexpired expiry.
7. Record the customer's explicit acceptance, request ID, terms/policy version and timestamp in an append-only transition/audit record.
8. Transition the order to `FULFILMENT_PENDING`, transition all eligible items to `FULFILMENT_PENDING`, and enqueue one idempotent FULFIL command per reservation group in the same transaction.

A zero price is not implicit consent. Creating an order or acquiring a hold must never issue tickets automatically.

The endpoint must not accept a price, amount, payment status, hold ID, ticket ID or credential from the client. It should accept only the explicit acceptance action and, if required, a versioned acceptance statement identifier.

### 3.2 Positive-value order (not enabled in this phase)

If the recomputed total is greater than zero, the free-order acceptance operation must reject with a stable `PAYMENT_REQUIRED` error and make no state changes.

A later Payments integration must define:

- an authenticated provider/webhook or service-to-service trust boundary;
- signature verification, replay protection and provider-event idempotency;
- exact order/currency/amount matching against immutable Commerce totals;
- durable payment-success evidence and audit history;
- handling for duplicate, delayed, reversed and ambiguous provider events.

Only verified payment success may make a positive-value order eligible for fulfilment. Do not create a placeholder public endpoint that accepts a client assertion of payment.

## 4. Durable fulfilment command

Use the existing `CommerceSagaCommand` with `commandType = FULFIL`. Do not add a second queue table.

The command is scoped to one reservation group and uses a deterministic key such as:

`commerce:order:<orderId>:group:<groupId>:fulfil:v1`

Its validated payload contains only server-derived values:

- customer user ID;
- order ID/reference;
- reservation group ID/reference;
- source Ticketing hold ID;
- exact ticket type, Commerce order-item ID and quantity mapping.

The payload must not contain prices supplied by the browser, credentials, private key material, or customer-controlled ticket IDs.

The worker must claim FULFIL alongside RESERVE/RELEASE with the existing lease and bounded retry mechanism. It calls the exported `ticketing.consumeAndIssueTicketHold` service contract. Ticketing remains responsible for its own transaction and all inventory mutations.

### Idempotency and ambiguous outcomes

- The reservation-group ID is the Ticketing consumption reference.
- The command key is stable across worker retries.
- A worker crash after Ticketing commits but before Commerce records success is recovered by replaying the exact same Ticketing request. Ticketing must return the same ticket identities without incrementing inventory again.
- A changed replay is a permanent conflict and must be surfaced for reconciliation.
- A consumed hold must never be released by Commerce compensation.
- FULFIL failures must not be routed through RESERVE compensation logic. Retry transient failures; classify permanent policy/eligibility failures; preserve a durable terminal state and operator-visible reason.

## 5. Persisting fulfilment results and credential safety

Commerce may persist only non-secret fulfilment references, for example:

- Ticketing hold ID;
- issued ticket IDs;
- public ticket references;
- ticket count;
- event/reservation/order references;
- completion timestamp and safe result status.

**Never persist or log the returned HMAC credential in Commerce saga payloads, result snapshots, audit metadata, outbox messages, application logs or error details.** The Ticketing internal call currently returns credentials for the caller; the Commerce adapter must explicitly discard them before persistence and logging.

Credentials must be retrieved from Ticketing through an authenticated owner-scoped read. Ticketing should regenerate the credential from the persisted ticket ID, event ID, ticket type ID, unit number and stored key version. The retrieval response must be restricted to the authenticated holder (or a narrowly authorized admission identity in a later phase), use TLS, and avoid credentials in URLs or logs.

Ticket list/read DTOs may expose public references and non-secret ticket details, but never key versions, raw keys, or credential material except in the dedicated owner-authorized credential response.

## 6. Ticketing eligibility recheck at consumption

The consume-and-issue transaction must revalidate the following after acquiring the hold lock and using database time:

- the hold is ACTIVE and unexpired;
- the holder account still exists and is ACTIVE;
- the event still exists and is not cancelled, completed, suspended, moderated/restricted, or otherwise blocked from admission;
- the organizer organization remains eligible;
- no active event access hold blocks admission;
- the hold belongs to the event and the exact persisted Ticketing lines and immutable source versions still match.

The event/organization eligibility policy must explicitly define whether already-acquired holds remain honorably consumable when sales are paused or the event has entered its live admission window. Do not accidentally apply the public catalogue's new-sale policy as the fulfilment policy.

Use a documented lock order and transaction tests to prevent races with event restrictions, hold expiry, release and ticket type capacity updates. Keep the existing hold-first and sorted-ticket-type locking discipline unless a reviewed lock-order change is required.

## 7. Multi-event orders and partial fulfilment

One Ticketing hold covers one event. A Commerce order may contain multiple reservation groups, so fulfilment across groups is a saga, not one atomic transaction.

- Process each group independently with a durable FULFIL command.
- If all groups succeed, mark all items/groups fulfilled/consumed and transition the order to `CONFIRMED`.
- If a group fails before any group is issued, release only still-active unconsumed holds through the existing RELEASE path and settle the order as failed/expired according to the cause.
- If one or more groups have already issued tickets and another group fails, do not claim atomic rollback and do not release consumed holds. Mark the order `PARTIALLY_FULFILLED`, preserve each group's actual state, queue release only for still-active unconsumed holds, and create an operator reconciliation record/alert.
- Do not automatically revoke issued tickets. Ticket revocation and refund policy are not implemented and require a separate approved lifecycle.
- Customer-facing order state must clearly distinguish fully confirmed from partially fulfilled; never represent partial fulfilment as success.

## 8. Required tests before enabling the path

### Commerce

1. Customer cannot accept another customer's order.
2. Acceptance is rejected unless the order is RESERVED and every group/item is eligible.
3. Server recomputation rejects stale, null, mismatched and positive totals.
4. Positive-value orders cannot enter FULFILMENT_PENDING through the free-order route.
5. Acceptance replay is idempotent and does not create duplicate FULFIL commands.
6. Concurrent acceptance requests create one durable transition/command per group.
7. A worker retry after Ticketing commit persists the same ticket references.
8. Credential strings never appear in Commerce database snapshots, logs, audit or outbox.
9. Multi-event partial failure yields PARTIALLY_FULFILLED and never releases a consumed hold.
10. A worker crash, expired lease, permanent error and duplicate command are handled deterministically.

### Ticketing

1. Inactive customer and blocked/cancelled event cannot consume a hold.
2. Event restriction racing issuance has a deterministic winner.
3. Hold expiry racing issuance produces exactly one terminal outcome.
4. Existing exact replay returns the same ticket identities and regenerated credentials.
5. Changed replay conflicts.
6. Capacity, audit and outbox invariants remain atomic under concurrency.
7. Owner-scoped ticket retrieval denies other customers and never exposes credentials in list/search responses.

## 9. Rollout and operational gates

- Keep `COMMERCE_RESERVATION_WORKER_ENABLED=false` by default. Do not enable it merely because the FULFIL code exists.
- Keep Commerce capability flags truthful: reservations and fulfilment remain disabled until the complete path and deployment configuration are verified.
- Ticket credential keyring configuration is mandatory for issuance and retrieval; missing/invalid keys fail closed.
- Release the zero-value path only after CI passes PostgreSQL integration tests, migration validation, typecheck, lint, format and build.
- Paid checkout remains disabled until Payments integration is independently reviewed and tested.
- Scanner/check-in, ticket transfer, refund, Vybe and accommodation fulfilment remain out of scope.

## 10. Implementation order

1. Correct the Ticketing issuance eligibility recheck and add race/negative tests.
2. Add Ticketing owner-scoped ticket list/detail/credential retrieval.
3. Add Commerce free-order acceptance with database-locked eligibility and idempotent FULFIL commands.
4. Extend the Commerce worker with the typed FULFIL handler and safe result persistence.
5. Add end-to-end PostgreSQL tests for zero-value order → reservation → acceptance → issuance → ticket retrieval, including retry and partial multi-event failure.
6. Update OpenAPI, frontend API contract and capability flags only when the backend path is actually releasable.
7. Keep positive-value orders blocked pending Payments.

No payment provider, public paid-checkout endpoint, scanner/check-in, transfer, refund, Vybe fulfilment or worker activation is authorized by this design.
