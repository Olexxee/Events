# Vybe Customer Booking Readiness Audit

**Status:** Audit complete; implementation of checkout/booking handoff remains gated on the separate Commerce contract  
**Verified:** 2026-12-01 (post media integration and provider workspace read-contract delivery)  
**Scope:** Customer path from published offering and availability through hold, durable booking, customer booking management and external Commerce/Payments boundary

## Executive finding

Vybe has a real discovery and read-only availability foundation, plus backend hold creation/release and an internal hold-to-booking conversion service. It does **not** yet have an end-to-end customer booking journey.

Do not add a browser-facing "Confirm booking" action. The current booking conversion service intentionally requires trusted server-side Commerce/Payments evidence and is not mounted on an HTTP route.

## What exists today

### Customer discovery and availability

- Public catalogue and public offering detail endpoints.
- Public quantity-pool availability by offering.
- Public time-slot occurrence discovery by offering and bounded timestamp window.
- Public CAPACITY and EXCLUSIVE time-slot availability.
- Public accommodation room-category discovery by offering.
- Public accommodation room-night availability using property-local date-only values.
- Frontend detail pages for catalogue, quantity-pool, time-slot and accommodation availability.

Relevant merged work:

- Backend [PR #54](https://github.com/Olexxee/Events/pull/54): public time-slot occurrence discovery.
- Backend [PR #55](https://github.com/Olexxee/Events/pull/55): public accommodation room-category discovery.
- Frontend [PR #29](https://github.com/Olexxee/event-frontend/pull/29): customer time-slot discovery and availability.
- Frontend [PR #30](https://github.com/Olexxee/event-frontend/pull/30): property-local accommodation room-night availability.

### Media delivery

Media delivery is now implemented:

- Server-managed multipart uploads through POST /api/v1/media/upload using the VYBE_OFFERING purpose.
- Organization-scoped relational attachments through PUT /api/v1/media/attachments/vybe-offerings/:offeringId, attached to the current draft version.
- Public catalogue responses resolve active relational attachments into delivery metadata and secure URLs.
- Arbitrary content.mediaRefs are not used; the content schema rejects mediaRefs and the attachment relation is the source of truth.

Relevant merged work:

- Backend PR #58: server-managed Cloudinary multipart uploads.
- Backend PR #59: domain media attachments.
- Backend PR #60: managed offering draft reads including active draft media attachments.

### Customer hold APIs

| Inventory model     | Create hold                                   | Read hold                                      | Release hold                                                              |
| ------------------- | --------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------- |
| Quantity pool       | `POST /api/v1/vybe/inventory/holds`           | No customer read route                         | `DELETE /api/v1/vybe/inventory/holds/:holdId`                             |
| CAPACITY time slot  | `POST /api/v1/vybe/time-slots/holds`          | No customer read route                         | `DELETE /api/v1/vybe/time-slots/holds/:holdId`                            |
| EXCLUSIVE time slot | `POST /api/v1/vybe/time-slots/resource-holds` | No customer read route                         | Same generic time-slot hold release route; dispatches by source hold type |
| Accommodation stay  | `POST /api/v1/vybe/accommodation/holds`       | `GET /api/v1/vybe/accommodation/holds/:holdId` | `DELETE /api/v1/vybe/accommodation/holds/:holdId`                         |

All hold creation/release operations are authenticated and owner-scoped. The availability endpoints remain read-only; they do not create holds.

### Durable booking and customer management

- `VybeBookingSourceType` currently supports `QUANTITY_POOL`, `CAPACITY_SESSION` and `EXCLUSIVE_RESOURCE`.
- `confirmVybeBookingFromHold` converts one supported source hold to one durable booking atomically, with inventory commitment, immutable offering/quote/terms snapshots, status history, audit and outbox.
- Confirmation is idempotent by source hold and requires an injected `VybeBookingConfirmationVerifier`.
- The verifier must establish either an accepted zero-value Commerce order or server-verified successful payment evidence. Browser redirects and client-supplied payment assertions are explicitly prohibited.
- The verifier is an internal service contract. There is no public or internal HTTP confirmation route mounted in Events.
- Owner-scoped customer booking reads exist:
  - `GET /api/v1/vybe/bookings`
  - `GET /api/v1/vybe/bookings/:bookingId`
- Customer cancellation exists:
  - `POST /api/v1/vybe/bookings/:bookingId/cancellation`
  - The booking-time cancellation policy snapshot controls eligibility; inventory release is atomic and does not imply a refund.

## Hard gaps blocking a complete customer booking

1. **No Commerce handoff exists.** Events has no Commerce module, checkout session, order-item API or service-to-service integration for the booking verifier.
2. **No Payments adapter exists.** Events has no Payments module or configured payment verification integration. The verifier port has no production adapter.
3. **No customer confirmation route exists.** This is intentional until authenticated server-to-server ownership, request signing/authentication, idempotency and compensation semantics are defined.
4. **No customer booking frontend exists.** There are no customer hold-selection, checkout handoff, booking list/detail or cancellation screens in the frontend.
5. **Accommodation booking is excluded from the approved booking aggregate.** Stay holds exist, but the booking source enum and conversion transaction do not support multi-night room allocation conversion. Do not route accommodation holds into the existing booking converter.
6. **Ticketing is a separate domain.** A Vybe booking reference is not an event ticket and must not be represented as a ticket or admission credential.

## Approved boundaries to preserve

- Commerce owns orders, checkout coordination and order-item idempotency.
- The independent Payments system owns collection and payment verification.
- Vybe owns inventory holds, durable booking commitment and service fulfilment state.
- Finance owns ledger, reconciliation, commissions, settlement and payouts.
- A paid booking is confirmed only after server-verified payment evidence; a free booking requires a verified zero-value Commerce order.
- Hold conversion and booking creation are one database transaction.
- A late payment after hold expiry must not create a confirmed booking. Compensation/refund is owned by Commerce/Payments.
- The first approved booking slice excludes accommodation room-night bookings. Keep accommodation availability read-only unless a separate stay-booking design is approved.
- Provider-approval/manual-confirmation booking is not in the initial booking release.

## Recommended implementation order

### B1 — Define the Commerce handoff contract

Before writing a checkout button or confirmation route, identify the Commerce service and define:

- authenticated server-to-server caller identity and authorization;
- create/resolve order-item contract with stable external order-item reference;
- the hold reference and expiry passed to Commerce;
- how Commerce requests trusted zero-value/payment verification;
- how Events invokes the booking conversion service without trusting the browser;
- idempotency and replay semantics across Commerce, Payments and Vybe;
- late-payment-after-expiry compensation;
- outbox event delivery and reconciliation for ambiguous network outcomes.

This contract must not move payment collection, payment states or financial ledger ownership into Events.

### B2 — Add the trusted integration adapter

- Implement the `VybeBookingConfirmationVerifier` adapter only against the approved Commerce/Payments contract.
- Keep the database conversion service internal.
- Expose a service-to-service operation or consume a trusted internal command/event; never expose the verifier to browser requests.
- Require authenticated service identity, strict request validation, idempotency and replay-safe responses.
- Add PostgreSQL and integration tests for payment success, zero-value orders, retries, hold expiry, late payment and compensation signaling.

### B3 — Build customer booking interaction

After B1/B2 are available:

1. Let the customer choose the relevant quantity or time-slot occurrence/resource.
2. Create the correct inventory-specific hold.
3. Present accepted offering and cancellation terms.
4. Hand the order item to Commerce.
5. Return to a booking result only after Events has a confirmed durable booking.
6. Add customer booking list/detail/cancellation screens against the existing owner-scoped APIs.
7. Display a booking reference as a booking reference, not as an event ticket.

### B4 — Separate accommodation booking design

Accommodation requires its own booking conversion design for multi-night allocation quantities, stay-date snapshots, property timezone, allocation release cutoffs, cancellation and per-night inventory release. It is not a small extension to time-slot booking.

### B5 — Keep media on the managed attachment contract

The server-managed Cloudinary upload and relational attachment contract is implemented. Continue to use the `VYBE_OFFERING` purpose and current draft-version attachment endpoint. Do not reintroduce arbitrary `mediaRefs` or reuse public media uploads for private provider evidence.

## Immediate decision needed

The separate Commerce/Payments system has not yet been identified by repository, service name or API contract in the Events project. Do not invent a base URL, auth scheme, webhook, or endpoint.

The next implementation can proceed as soon as the Commerce owner/repository is identified or the product owner authorizes defining the external Commerce API contract first. Until then, keep Vybe booking controls hidden and retain the current read-only availability experience.
