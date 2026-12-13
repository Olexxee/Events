# Ticketing — Hold Consumption and Admission Ticket Issuance

**Status:** Proposed design gate; no schema or runtime changes authorized by this document alone.  
**Baseline:** `main` after backend PR #112, commit `4ecbb6c`.  
**Scope:** Ticketing-owned atomic hold consumption and per-unit admission ticket issuance. Admission scanning/check-in, transfers, refunds and Payments remain separate phases.

## 1. Decision

A Ticketing hold is an inventory reservation, not an admission ticket. `TicketHoldStatus.CONSUMED` is not sufficient evidence that a customer received valid admission credentials.

The fulfilment operation must atomically:

1. Validate the exact Commerce reservation and customer ownership.
2. Lock and consume one still-active, unexpired event-scoped hold.
3. Verify every hold line against its corresponding immutable Commerce order item reference and quantity.
4. Create one issued-ticket row and one independently verifiable credential per ticket unit.
5. Increment each ticket type's issued quantity exactly once.
6. Write audit and outbox records in the same transaction.

No public browser endpoint may consume a hold or issue tickets. Commerce can call the Ticketing service contract only after Commerce has moved the order to `FULFILMENT_PENDING` through its own trusted eligibility policy.

## 2. Existing implementation confirmed

The current implementation provides:

- `TicketHold` with customer, event, checkout reference, expiry, consumed-at timestamp and unique consumption reference.
- `TicketHoldLine` with ticket type, quantity, type version, unit price and currency snapshots.
- `TicketType.issuedQuantity`, included in the capacity invariant.
- `IssuedTicket` with one row per ticket unit, immutable source snapshots, stable public reference and credential key version.
- Customer-scoped hold creation and atomic consume-and-issue in `src/modules/ticketing/ticketing.db.ts`.
- Versioned HMAC credentials with deterministic regeneration and constant-time verification.
- Ticket hold expiry with bounded row locking, audit and a deduplicated outbox event (PR #112).

The remaining gaps are the consumption-time event/customer eligibility recheck, owner-scoped customer ticket retrieval, and the Commerce fulfilment adapter/eligibility gate. Admission scanning/check-in, transfer, refund and revocation remain separate lifecycle work.

## 3. Domain ownership and authorization

- Ticketing owns hold status, issued tickets, credential verification and admission.
- Commerce owns order eligibility, order-item identity, payment/free-order policy and saga orchestration.
- Ticketing stores Commerce order, reservation-group and order-item identifiers as opaque references. It must not add foreign keys to Commerce tables or import Commerce persistence code.
- The consume-and-issue operation is an internal service contract, not a customer route.
- A customer session is not an internal fulfilment credential. If the modules are separated into services, the adapter must use a dedicated service identity, narrowly scoped authorization, replay protection and authenticated payload integrity.
- The Ticketing service must not decide whether an order is paid. Commerce must not invoke fulfilment for a positive-value order without a trusted Payments success result. A zero-total order still requires explicit server-side free-order acceptance.

## 4. Proposed persistence model

### 4.1 TicketHold additions

Add:

| Field                  | Type                          | Purpose                                     |
| ---------------------- | ----------------------------- | ------------------------------------------- |
| `consumedAt`           | nullable timestamptz          | Exact successful consumption time           |
| `consumptionReference` | nullable varchar(180), unique | Stable Commerce reservation-group reference |

The unique consumption reference prevents one reservation group from consuming multiple holds. The original `checkoutReference` remains the Commerce order reference and is immutable after hold creation.

The hold's terminal transition must be conditional on `status = ACTIVE` and `expires_at > transaction_timestamp()`. The database transaction timestamp is authoritative; do not trust an application-provided expiry time.

### 4.2 IssuedTicket

Create a Ticketing-owned `IssuedTicket` table with:

| Field                           | Type                   | Purpose                                         |
| ------------------------------- | ---------------------- | ----------------------------------------------- |
| `id`                            | UUID                   | Internal ticket identity and credential subject |
| `publicReference`               | unique varchar         | Customer-facing, non-secret reference           |
| `eventId`                       | UUID FK                | Event admission scope                           |
| `ticketTypeId`                  | UUID FK                | Source ticket type                              |
| `holdId`                        | UUID FK                | Consumed source hold                            |
| `holdLineId`                    | UUID FK                | Exact source line                               |
| `holderUserId`                  | UUID FK                | Initial ticket owner                            |
| `commerceOrderReference`        | varchar(160)           | Opaque Commerce order ID                        |
| `commerceReservationReference`  | varchar(180)           | Opaque reservation-group ID                     |
| `commerceOrderItemReference`    | varchar(180)           | Opaque order-item ID                            |
| `unitNumber`                    | positive integer       | Stable unit index within the order item         |
| `ticketTypeVersion`             | integer                | Immutable source version                        |
| `ticketNameSnapshot`            | varchar(120)           | Name at purchase                                |
| `ticketDescriptionSnapshot`     | nullable varchar(2000) | Description at purchase                         |
| `admissionClassSnapshot`        | nullable varchar(120)  | Admission class at purchase                     |
| `benefitsSnapshot`              | JSON                   | Benefits at purchase                            |
| `unitPriceMinor`                | bigint                 | Immutable price in minor units                  |
| `currency`                      | char(3)                | Currency snapshot                               |
| `credentialKeyVersion`          | integer                | Key version used to sign this ticket            |
| `status`                        | enum ACTIVE / REVOKED  | Issued-ticket lifecycle                         |
| `issuedAt`                      | timestamptz            | Issuance time                                   |
| `revokedAt`, `revocationReason` | nullable               | Audited revocation state                        |

All relations remain inside Ticketing (Event, TicketType, TicketHold, TicketHoldLine and User). Commerce references are opaque strings with no cross-domain foreign keys.

Required uniqueness and indexes:

- Unique `(holdLineId, unitNumber)`: no duplicate unit issuance from a hold line.
- Unique `(commerceOrderItemReference, unitNumber)`: a Commerce item unit can only produce one ticket.
- Unique `publicReference`.
- Index `(eventId, status, issuedAt)` for event operations.
- Index `(holderUserId, issuedAt)` for customer ticket history.
- Index `(holdId)` for issuance reconciliation.

The schema must constrain `unitNumber > 0`, positive source quantity, and non-negative price. Migration SQL should add explicit PostgreSQL CHECK constraints where Prisma cannot express them.

### 4.3 Credential representation

Do not store raw QR bearer tokens in plaintext.

Use a versioned HMAC credential derived from the immutable ticket identity:

- Token format: `tk.<keyVersion>.<ticketId>.<signature>`.
- Signature: HMAC-SHA-256 over a canonical string containing ticket ID, event ID, ticket type ID and unit number.
- Store the key version on the ticket; keep versioned secrets in the deployment secret manager.
- Retain old verification keys while any non-revoked ticket references them. Rotation changes the active signing key but does not invalidate previously issued tickets.
- Compare signatures in constant time. Credential validation must also load the ticket and confirm ACTIVE status and event scope; a valid signature alone is not admission.
- Never log credential strings or include them in audit/outbox payloads.

The keyring must be validated when issuance/validation is enabled. Missing key material must fail closed. The credential is a bearer secret: return it only to the authenticated ticket owner or an authorized admission scanner over TLS, never in public catalogue responses or URLs.

## 5. Consume-and-issue service contract

Proposed internal service input:

```ts
type ConsumeAndIssueTicketHoldInput = {
  holdId: string;
  customerUserId: string;
  commerceOrderReference: string;
  commerceReservationReference: string;
  items: Array<{
    ticketTypeId: string;
    commerceOrderItemReference: string;
    quantity: number;
  }>;
};
```

The caller cannot provide ticket price, ticket name, admission class, benefits, ticket version, credential, or issued ticket IDs. Ticketing derives all source snapshots from the persisted hold lines and ticket type versions.

### Preconditions

- Hold exists and belongs to `customerUserId`.
- Hold's `checkoutReference` exactly equals `commerceOrderReference`.
- Hold's event and line set match the request exactly.
- Each line maps to one unique Commerce order-item reference and exact quantity.
- The source ticket version, price and currency are copied from the hold line; the corresponding immutable version row must exist and match.
- Hold is ACTIVE and has not expired according to the database transaction timestamp.
- The customer account is still eligible and the event is not cancelled, suspended or otherwise blocked from admission.
- The reservation reference is stable and unused by another hold.

### Transaction and lock order

1. Begin a PostgreSQL transaction.
2. Lock the hold row `FOR UPDATE`. This serializes consumption against the expiry sweep and release path. Exactly one terminal transition wins.
3. Lock referenced TicketType rows in ascending ID order to avoid deadlocks across multi-line holds.
4. Validate ownership, checkout reference, reservation reference, exact line mapping and expiry using the transaction timestamp.
5. Check whether this exact consumption reference has already been completed. If so, validate the request fingerprint and return the existing ticket identities; a changed replay is a conflict.
6. Conditionally change the hold from ACTIVE to CONSUMED and set `consumedAt` / `consumptionReference`.
7. Create exactly `quantity` IssuedTicket rows per hold line, with unit numbers 1..quantity and source snapshots copied from Ticketing-owned records.
8. Increment `TicketType.issuedQuantity` by the exact line quantity once. Preserve `issuedQuantity + active unexpired holds <= capacity`.
9. Write one hold-consumed audit event and deduplicated ticket-issued outbox messages in the same transaction. Outbox payloads contain ticket IDs/references and order references only, never credential strings.
10. Commit. Any failure rolls back hold consumption, issued rows, counters, audit and outbox together.

The expiry worker uses `FOR UPDATE SKIP LOCKED` against the same hold rows. If expiry wins, issuance must reject the expired hold. If consumption wins while the hold is still valid, the expiry worker must skip it. There is no intermediate state in which the hold is consumed but tickets are absent.

### Idempotency and ambiguous outcomes

- The reservation-group reference is the fulfilment idempotency identity.
- The unique order-item/unit and hold-line/unit constraints are final database defenses against duplicate issuance.
- A replay with the same references and same canonical line mapping returns the same ticket IDs and never increments `issuedQuantity` again.
- A replay with a different order, customer, line mapping or quantity returns a conflict.
- A process crash before commit leaves no issuance. A crash after commit is recovered by replaying the same command and reading the already-created tickets.
- Credentials are derived from stable ticket IDs and their stored key version, so a retry can reproduce the same QR credential without storing raw bearer tokens.

## 6. Audit and events

Required audit actions:

- `ticketing.hold.consumed` — hold, event, order/reservation references and line quantities.
- `ticketing.ticket.issued` — issuance identity and count; no raw credential.
- `ticketing.ticket.revoked` — actor, reason and ticket identity (revocation implementation can follow separately).

Required outbox contract:

- One deduplicated `TicketIssued` event per issued ticket or an equivalently replay-safe batch event.
- Event payload contains ticket ID, public reference, event ID, holder ID and opaque Commerce references.
- Credential signatures and key material must never enter the outbox.

## 7. Admission is a separate lifecycle

This slice creates an issued admission credential; it does not implement scanning or check-in.

A later admission phase must provide:

- Scanner authorization scoped to the event and admission window.
- Credential signature validation plus database status and event-scope validation.
- Atomic duplicate-scan prevention. A second scan must return an explicit already-admitted result, not a second successful admission.
- Append-only scan/check-in audit records with scanner identity and request correlation.
- Revocation checks and operational handling for offline scanners.
- No trust in a screenshot, customer account session, or client-side “ticket valid” flag.

Do not add check-in columns or speculative scanner state to this issuance migration. Design the admission state machine separately.

## 8. Failure and policy boundaries

- A consumed hold must never be released by the reservation compensation worker.
- Issuance is all-or-nothing for one event-scoped hold. A multi-event Commerce order remains a saga across event groups; partial fulfilment must be represented explicitly.
- A ticket issue operation must not be callable from a browser or public API.
- A zero-value order requires explicit Commerce acceptance before the call.
- A positive-value order requires trusted payment success before the call. Reservation or hold status is not payment evidence.
- Ticket transfer, refund, cancellation policy, resale, guest transfer and Vybe fulfilment are excluded.
- Ticket issuance does not automatically confirm the whole Commerce order. Commerce confirms only after every required reservation group has a durable fulfilment result.

## 9. Required test matrix before implementation is released

PostgreSQL integration tests must cover:

1. Exact one-ticket-per-unit issuance for a multi-line, multi-quantity hold.
2. Source snapshots remain immutable after ticket type edits.
3. Wrong customer, order reference, reservation reference, item mapping or quantity is rejected.
4. Expired, released, already-consumed and wrong-event holds are rejected.
5. Same idempotency replay returns the same ticket IDs and does not increment issued quantity twice.
6. Changed replay conflicts.
7. Concurrent duplicate consume requests create one issuance only.
8. Concurrent expiry and consumption produce exactly one terminal hold state.
9. Capacity remains invariant under concurrent holds and consumption.
10. Any injected failure rolls back hold status, ticket rows, counters, audit and outbox.
11. HMAC credentials are deterministic for the same ticket/key version, invalid for altered IDs/signatures, and valid across key rotation while the old key remains configured.
12. Raw credentials never appear in database plaintext fields, logs, audit metadata or outbox payloads.

## 10. Implementation sequence

1. Review and approve this contract and the Prisma schema blueprint.
2. Add the Ticketing schema models/fields, PostgreSQL constraints and a forward-only migration.
3. Implement the internal consume-and-issue service and credential keyring/validation helpers.
4. Add PostgreSQL concurrency, rollback, idempotency and credential tests.
5. Add an internal Commerce fulfilment adapter only after the trusted free-order/payment eligibility contract and service authorization are implemented.
6. Implement admission/check-in separately.
7. Keep public checkout disabled until the full reserve → eligibility → fulfil → customer ticket retrieval flow is verified.

No migration or public route is part of this design-gate PR.
