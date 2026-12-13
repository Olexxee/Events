# Vybe × Commerce — Integration and Readiness Audit

**Status:** Audit complete; implementation sequencing required before customer checkout  
**Verified:** 2026-12-02 against the current `main` documentation, booking service contracts, Prisma schema, and prior customer/provider readiness audits.  
**Purpose:** Audit Vybe alongside Commerce so the mixed ticket + experience journey is designed around real domain capabilities rather than UI assumptions.

## 1. Executive finding

Vybe has substantial domain foundations: provider governance, immutable offering versions, public discovery, category-specific availability, quantity/time-slot/accommodation inventory, owner-scoped holds, and an internal booking conversion service for three inventory types.

Vybe is **not yet end-to-end booking ready**. Its customer journey stops before a trusted Commerce handoff and durable booking confirmation. Provider inventory operations also lack a complete organization-scoped management lifecycle. The existing accommodation hold system is not supported by the approved booking converter.

Do not expose a customer-facing reserve/confirm/checkout action yet. Do not route all Vybe inventory through one generic reservation model.

## 2. Verified capability map

| Capability                                                                           | Current state                                                                                                                     | Readiness                |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Provider profile and category-scoped approval                                        | Backend governance and organization-scoped approval reads exist                                                                   | Foundation present       |
| Offering drafts and immutable published versions                                     | Implemented, with managed reads and relational media attachments                                                                  | Foundation present       |
| Public discovery and offering detail                                                 | Backend APIs and customer discovery/detail frontend exist                                                                         | Read path present        |
| Quantity-pool availability and holds                                                 | Implemented; owner-scoped create/release                                                                                          | Hold primitive present   |
| Time-slot occurrence discovery and capacity holds                                    | Implemented                                                                                                                       | Hold primitive present   |
| Exclusive-resource holds                                                             | Implemented with shared occupancy and PostgreSQL interval protection                                                              | Hold primitive present   |
| Accommodation room-category discovery, room-night availability and multi-night holds | Implemented with property-local dates, allocation lots and capacity guards                                                        | Hold primitive present   |
| Durable booking conversion                                                           | Internal atomic converter for QUANTITY_POOL, CAPACITY_SESSION and EXCLUSIVE_RESOURCE only                                         | Internal only            |
| Customer booking reads and cancellation                                              | Owner-scoped APIs and policy-snapshot cancellation implemented                                                                    | Backend present          |
| Customer booking UI                                                                  | No hold-to-order journey, booking list/detail or cancellation screens                                                             | Missing                  |
| Provider inventory workspace                                                         | No complete organization-scoped read/update/deactivate lifecycle across pools, occurrences/resources and accommodation supply     | Incomplete               |
| Provider booking operations                                                          | Provider booking views, completion/no-show and provider/platform cancellation remain separate work                                | Missing/incomplete       |
| Commerce integration                                                                 | No Commerce runtime adapter or trusted confirmation verifier implementation                                                       | Missing                  |
| Quote snapshot for Commerce                                                          | Holds preserve offering version, but there is no complete server-issued price quote snapshot contract for all supported inventory | Blocking gap             |
| Accommodation booking conversion                                                     | Explicitly excluded from current booking aggregate/converter                                                                      | Separate design required |

Relevant implementation and design references:

- `docs/VYBE_DESIGN.md`
- `docs/VYBE_BOOKING_DESIGN.md`
- `docs/VYBE_CUSTOMER_BOOKING_READINESS_AUDIT.md`
- `docs/VYBE_PROVIDER_INVENTORY_MANAGEMENT_AUDIT.md`
- `docs/VYBE_PROVIDER_WORKSPACE_READ_CONTRACTS.md`
- `src/modules/vybe-bookings/vybe-bookings.contracts.ts`
- `src/modules/vybe-bookings/vybe-bookings.db.ts`

## 3. Critical integration gaps

### V1 — No server-side quote/price lock contract

Vybe price is part of the immutable published offering version's JSON content. Current quantity-pool/time-slot holds snapshot the offering version, but do not persist a complete authoritative quote (amount, currency, pricing unit, quantity, line total and quote reference) suitable for Commerce.

The browser subtotal is display-only. Commerce must obtain price from Vybe, not accept browser-supplied price. Add a server-side quote snapshot contract and bind the resulting quote to the hold/booking conversion evidence. Define how price changes between quote and hold are handled and how quote expiry relates to the hold expiry.

### V2 — Accommodation is not a supported booking source

Accommodation has its own multi-night allocation, property timezone, release-cutoff and per-night capacity semantics. Its holds cannot be passed into `confirmVybeBookingFromHold`, whose source types are only QUANTITY_POOL, CAPACITY_SESSION and EXCLUSIVE_RESOURCE.

Keep accommodation availability and holds separate. Approve a dedicated stay-booking conversion design covering allocation-lot snapshots, all-night commitment, cancellation, per-night release, provider cutoff and concurrency before enabling it in Commerce.

### V3 — No trusted Commerce adapter

The booking converter requires an injected `VybeBookingConfirmationVerifier` that proves either a zero-value Commerce order acceptance or trusted payment verification. It is intentionally not mounted on a browser-facing route and has no production adapter.

Commerce must define authenticated service identity, stable order-item reference, exact amount/currency/quote matching, idempotency, replay handling, late-payment-after-expiry behavior and compensation before this adapter is implemented. Payment collection remains outside Events/Vybe.

### V4 — Customer booking frontend is incomplete

Discovery, detail and read-only availability exist. Customer hold selection, Commerce handoff, booking result, booking history/detail and cancellation UI do not yet form a complete journey. Build them only against working server contracts; do not make availability reads look like reservations.

## 4. Provider operations gaps

The existing provider inventory audit identified the following gaps:

1. Quantity pools have create/adjust writes but lack organization-scoped configuration reads and complete adjustment history reads.
2. Time-slot occurrences, resource groups and resources have creation paths but lack complete managed list/detail/update/cancel/deactivate operations.
3. Accommodation property reads are creator/user-scoped rather than consistently organization-scoped; room categories, allocation batches and per-night supply need complete managed reads.
4. Evidence-dependent inventory writes exist, but there is no private provider evidence storage/access contract. Public Cloudinary offering media must not be reused for private evidence.
5. Offering publish readiness does not consistently require the category-specific inventory/supply to be configured. PUBLISHED must not be treated as BOOKABLE.
6. Event association modes PROVIDER_WIDE, EVENT_SPECIFIC and EVENT_ASSOCIATED need defined visibility/discovery semantics before non-provider-wide modes are exposed in provider UI.

Required response: private evidence model; organization-scoped inventory read contracts; safe lifecycle operations; category-specific publish-readiness service rechecked transactionally at publish; then provider inventory UI.

## 5. Booking lifecycle and policy findings

Already implemented:

- Atomic hold-to-booking conversion for the three supported source types.
- Immutable offering, quote/confirmation and accepted terms snapshots in the booking.
- Owner-scoped customer booking reads.
- Customer cancellation with immutable policy/cutoff snapshot and atomic source-inventory release.
- Cancellation does not imply refund; refund/payment/finance consequences remain separate.

Still outstanding:

- Provider/platform cancellation design remains proposed and requires approval of its nine decisions in `docs/VYBE_PROVIDER_PLATFORM_CANCELLATION_DESIGN.md`.
- Provider booking operations (view, scoped completion/no-show) and notifications are not complete.
- Replacement-first rescheduling and operational reconciliation/observability remain later work.
- The current cancellation/booking implementation must be reviewed for production operational recovery before enabling customer checkout.

Do not conflate a booking being CONFIRMED with paid/refunded state. Do not silently cancel existing bookings when a provider is suspended or an offering is unpublished.

## 6. Commerce and Vybe reservation boundary

Commerce owns the order, order items, reservation groups and saga state. Vybe owns its source holds, bookings, inventory accounting, cancellation and service fulfilment.

For supported Vybe types:

- Preserve QUANTITY_POOL, CAPACITY_SESSION and EXCLUSIVE_RESOURCE as distinct adapter strategies.
- Create one Commerce reservation group per Vybe holdable source commitment.
- Persist opaque hold ID, exact expiry, quote snapshot/reference and source type in Commerce.
- Acquire holds through Vybe service contracts; never access Vybe tables directly.
- On any mixed-basket failure, Commerce compensates every successful Ticketing/Vybe hold and durably tracks unresolved releases.
- After trusted free-order acceptance or future trusted Payments success, Commerce invokes the Vybe booking conversion through an authenticated internal adapter.
- If booking conversion fails after a late/ambiguous payment result, preserve an explicit exception for compensation/refund handling; do not claim confirmation.

A ticket benefit may create an explicit entitlement in a future design, but must not silently reserve a Vybe room, table or service.

## 7. Dependency-ordered work graph

```text
Commerce contract review ───────────────┐
                                        ├─> Commerce schema and durable saga
Vybe quote/hold contract ───────────────┘            │
                                                     ├─> Ticketing + Vybe adapters
Vybe provider evidence/readiness contracts           │
  └─> provider inventory operations/UI                │
                                                     └─> trusted fulfilment adapters
Ticketing consume/issuance contract ─────────────────┤
Vybe confirmation adapter (3 supported types) ──────┘
                 │
                 v
       free-order end-to-end journey
                 │
                 v
       customer checkout/booking UI
                 │
                 v
       Payments integration (last)

Accommodation stay-booking design is a separate branch and must not block the three supported Vybe hold types.
Provider/platform cancellation approval and provider operations are parallel Vybe readiness work, not prerequisites for the first internal Commerce reservation saga, but are launch-readiness gates for a full provider-operated marketplace.
```

## 8. Recommended implementation sequence

1. Approve the Commerce order/item/reservation-group and state contracts.
2. Define Vybe quote snapshot + hold contract, including price basis, currency, quantity, expiry and immutable quote reference.
3. Review Commerce Prisma schema/migration and Vybe quote persistence separately.
4. Implement durable Commerce saga and distinct adapters for Ticketing and the three supported Vybe hold types.
5. Implement authenticated trusted free-order confirmation and Vybe verifier adapter; keep payment verifier unconfigured until Payments exists.
6. Complete Ticketing consume/issuance and verify Vybe booking conversion as fulfilment.
7. Build the free-order end-to-end path before payment-provider integration.
8. Build customer booking/checkout UI only after server-side reservation and fulfilment contracts pass.
9. In parallel, close Vybe provider inventory evidence/read/lifecycle/readiness gaps and approve provider/platform cancellation decisions.
10. Design accommodation stay-booking separately; do not squeeze it into the time-slot booking model.
11. Payments remains the final phase.

## 9. Explicit exclusions

- No payment provider, wallet, ledger, refund execution, commissions, settlement or payouts in the first Commerce slice.
- No generic inventory table replacing Vybe's category-specific inventory models.
- No direct Commerce writes to Vybe or Ticketing persistence.
- No accommodation conversion through the existing booking converter.
- No browser-facing booking confirmation or payment-success assertion.
- No publish action based solely on provider approval or PUBLISHED offering status.
- No private evidence documents stored in public media attachments.
