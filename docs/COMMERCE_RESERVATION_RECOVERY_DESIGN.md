# Commerce Reservation Recovery Design

Status: Proposed implementation contract
Updated: 2026-12-08

## Purpose

Define a controlled recovery path for Commerce reservation commands that exhaust their retry budget, especially RELEASE commands. A dead-lettered release can leave a reservation group in `COMPENSATION_REQUIRED` and an order in `COMPENSATING`. That is intentionally safer than declaring the order terminal while inventory may still be held, but it is not an acceptable long-term operational state.

This design does not enable workers, fulfil orders, consume holds, issue tickets, or authorize customer-facing retry operations.

## Ownership and authority

- Commerce owns saga commands, reservation-group state, order state, recovery decisions and the operator audit trail.
- Ticketing remains the only authority that can inspect and release a Ticketing hold. Commerce must call the existing customer-scoped Ticketing release contract; it must never mutate TicketHold rows directly.
- Recovery is an operator-only capability. Customer authentication is insufficient.
- Only explicitly authorized platform operators (initially PLATFORM_ADMIN or SUPER_ADMIN) may inspect and act on dead-lettered reservation commands. SUPPORT and FINANCE_ADMIN do not receive release-recovery authority by default.
- The authenticated actor ID and request ID must be derived from trusted request context, never accepted from request body fields.

## Operator visibility

Provide a paginated, filterable operational view of unresolved reservation work, including:

- Order public reference and internal order ID.
- Order status and latest compensation reason.
- Reservation group ID, domain, status and last error code.
- Command ID, type, status, attempts/max attempts, last error code, failed timestamp and created/updated timestamps.
- Whether a source hold reference is known.
- Whether the command is eligible for retry or requires manual investigation.

Do not expose customer email, phone, access tokens, ticket credentials, raw command payloads, or unrestricted personal data. Payloads must be represented by a validated, redacted summary. The read path must be bounded and cursor-paginated; it must not scan the entire command table.

## Recovery actions

### Retry a dead-lettered RELEASE command

The operator action must:

1. Require PLATFORM_ADMIN or SUPER_ADMIN authorization.
2. Lock the order and command rows in a consistent order.
3. Confirm the command is RELEASE, status is DEAD_LETTER, and the reservation group is still unresolved.
4. Validate the stored payload against the release schema and confirm its hold ID matches the group's source hold reference.
5. Reject a consumed hold or any contradictory state. A consumed hold is not releasable through this workflow and must remain unresolved for a separate fulfilment/refund investigation.
6. Move the same command back to RETRY (or create a new command only if a documented idempotency rule proves that safe); preserve its idempotency key and payload.
7. Reset only retry scheduling/lease fields. Do not erase attempt history, prior error evidence or the dead-letter timestamp.
8. Append an operator-attributed audit record and an order transition/operational event in the same database transaction.
9. Ensure the existing worker reclaims the command and calls Ticketing's release contract. The Ticketing release operation must remain idempotent.
10. Return a stable result that makes duplicate operator submissions safe.

A retry request must not directly set a reservation group to RELEASED or an order to EXPIRED/FAILED. Those states may be reached only after the Ticketing release result has been confirmed and persisted by the worker.

### Reconcile an already-terminal Ticketing hold

A separate reconciliation action may be added only if it queries Ticketing through an internal domain-owned contract and confirms the hold is RELEASED or EXPIRED. It must never infer terminality from a stale Commerce snapshot or operator assertion. The reconciliation result, actor and source evidence must be audited atomically with Commerce state updates.

### No manual force-release or force-terminal action

Do not provide a button or endpoint that marks a group RELEASED, EXPIRED, FAILED, or an order terminal without authoritative Ticketing evidence. Do not permit operators to rewrite the hold ID or customer identity in a release payload.

## Concurrency and terminal-state invariants

- A reservation command may be PROCESSING in Commerce while its Ticketing hold is being acquired and another event group expires.
- If the order enters COMPENSATING before the in-flight reservation is persisted, the late-acquired hold must be recorded as COMPENSATION_REQUIRED and a durable RELEASE command must be enqueued in the same transaction.
- The order must not become EXPIRED or FAILED while any group is RESERVED, COMPENSATION_REQUIRED, RESERVING, or otherwise unresolved, or while any RESERVE/RELEASE command is PENDING, RETRY, or PROCESSING.
- A DEAD_LETTER release is unresolved work and blocks terminal order transition.
- A worker lease expiry may cause duplicate processing. Stable command idempotency and Ticketing release idempotency must make that safe.
- Lock order for order, group and command rows must be consistent across worker and operator transactions to avoid deadlocks.
- Recovery action and audit record must commit or roll back together.

## Required tests

PostgreSQL integration tests must cover:

1. An authorized operator can list only bounded, redacted unresolved work.
2. Unauthenticated and unauthorized actors cannot inspect or retry.
3. Retry rejects non-RELEASE commands, non-DEAD_LETTER commands, malformed payloads, mismatched order/group/hold references and consumed holds.
4. Successful retry preserves command identity/idempotency key, clears stale lease state, records actor/request audit evidence and is safe under duplicate submissions.
5. A failed retry transaction leaves command, group, order and audit unchanged.
6. A retried command calls the existing Ticketing release path and only terminalizes the group after an authoritative RELEASED/EXPIRED result.
7. A dead-lettered release blocks order terminalization.
8. Deterministic multi-event race: pause an in-flight RESERVE after Ticketing hold acquisition but before Commerce persistence; expire another event's hold and process its outbox event; resume the in-flight command; assert the late hold is durably queued for release and the order remains non-terminal until every hold is confirmed released/expired.
9. Duplicate worker execution and expired leases do not create duplicate release effects or false terminal transitions.

The race test must use explicit synchronization barriers or test-only injected collaborators. Do not rely on sleeps or timing luck.

## Rollout

- Keep `COMMERCE_RESERVATION_WORKER_ENABLED` disabled by default.
- Ship operator visibility and recovery behind the existing authorization boundary.
- Verify PostgreSQL integration tests and CI on the exact PR head.
- Exercise recovery in a non-production environment with a deliberately dead-lettered release.
- Enable reservation processing only after operator recovery, race coverage, alerting and runbook readiness are verified.
- Keep an alert on age/count of DEAD_LETTER RELEASE commands and orders stuck in COMPENSATING.

## Explicitly out of scope

- Customer retry endpoints.
- Manual inventory edits or direct Ticketing database writes from Commerce.
- Ticket issuance, payment confirmation, refunds, transfers and admission scanning.
- Enabling the Commerce worker in production.
