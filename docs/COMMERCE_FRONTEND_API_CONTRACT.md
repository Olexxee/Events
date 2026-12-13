# Commerce customer API contract

**Status:** Implementation contract for the first customer-facing Commerce slice.
**Base path:** `/api/v1`
**Authentication:** Required bearer access token for every endpoint.
**Currency:** NGN only. All monetary values crossing JSON boundaries are decimal integer strings.
**Current checkout capability:** Ticketing order intent only. Vybe order lines remain disabled until its source selection, quote and reservation adapter contract is implemented. Accommodation is excluded.

This document is the source of truth for the frontend integration. Do not infer API behaviour from Prisma models.

## Integration rules

- The customer identity is derived from the authenticated access token. The client must not send `customerUserId`.
- `POST /orders` requires an `Idempotency-Key` header (8–128 visible ASCII characters). Generate one UUID per user checkout attempt and reuse it only when retrying the exact same payload.
- The client sends sellable identifiers and quantities only. It must never send a price, total, currency override, title snapshot, order status or reservation status.
- The backend resolves current Ticketing catalogue data and creates immutable selection snapshots. The order total remains unresolved until a later reservation phase returns authoritative hold prices.
- A successful order-intent response is not a reservation, ticket, admission credential, payment or booking confirmation.
- A request with the same customer, idempotency key and canonical payload returns the original order. Reusing the key with a different payload returns `409 IDEMPOTENCY_KEY_REUSED`.
- IDs are opaque strings. Clients must not parse IDs or depend on their format.
- Timestamps are ISO 8601 UTC strings.
- Clients must branch on stable `status` and `error.code` values, not message text.
- All responses include `x-request-id`. Include it in support reports; do not generate a replacement when reporting a server error.
- Call `GET /api/v1/commerce/capabilities` to discover which order-intent domains and later checkout stages are enabled.

## Endpoints

### Read Commerce capabilities

`GET /api/v1/commerce/capabilities`

Call this before rendering any Commerce action. It is the server-owned feature gate; do not hardcode staged release availability in the frontend.

Response:

```json
{
  "success": true,
  "data": {
    "orderIntents": { "enabled": true, "domains": ["TICKETING"] },
    "reservations": {
      "enabled": false,
      "reasonCode": "RESERVATION_SAGA_NOT_RELEASED"
    },
    "fulfilment": {
      "enabled": false,
      "reasonCode": "DOMAIN_FULFILMENT_NOT_RELEASED"
    },
    "payments": { "enabled": false, "reasonCode": "PAYMENTS_DEFERRED" }
  }
}
```

The current release permits Ticketing order intents only. It does not yet permit reservation, fulfilment or payment. The UI must not display a completed checkout or payment action based on `orderIntents.enabled`.

### Create an order intent

`POST /api/v1/orders`

Headers:

- `Authorization: Bearer <access-token>`
- `Content-Type: application/json`
- `Idempotency-Key: <client-generated-key>`

Request:

```json
{
  "items": [
    {
      "domain": "TICKETING",
      "eventId": "uuid",
      "ticketTypeId": "uuid",
      "quantity": 2
    }
  ]
}
```

Rules:

- 1–20 lines per request.
- Duplicate `ticketTypeId` values are rejected; send one line per ticket type.
- Quantity must be a positive integer and satisfy the current Ticketing min/max order rules.
- Every event and ticket type must be currently visible and sellable to the authenticated customer.
- All ticket lines for the same event share one reservation group internally.
- Prices in the response are explicitly marked as catalogue previews and stored only in the immutable selection snapshot. The authoritative `quoteSnapshot` remains empty until the source hold is acquired. Previews are not locked quotes and must not be presented as a payable total.
- The first slice accepts Ticketing only. A `VYBE` line returns `422 COMMERCE_DOMAIN_NOT_AVAILABLE` until its adapter is released.

Success: `201 Created` for a new intent, or `200 OK` when an identical idempotent request replays an existing intent.

```json
{
  "success": true,
  "data": {
    "order": {
      "id": "uuid",
      "reference": "COM-...",
      "status": "CREATED",
      "currency": "NGN",
      "pricing": {
        "status": "PENDING_RESERVATION",
        "subtotalMinor": null,
        "totalMinor": null
      },
      "items": [
        {
          "id": "uuid",
          "lineNumber": 1,
          "domain": "TICKETING",
          "sellableType": "TICKET_TYPE",
          "sourceReference": "uuid",
          "eventId": "uuid",
          "title": "General admission",
          "description": null,
          "quantity": 2,
          "pricingUnit": "TICKET",
          "cataloguePreview": {
            "unitAmountMinor": "500000",
            "currency": "NGN",
            "sourceVersion": 3
          },
          "status": "PENDING_RESERVATION"
        }
      ],
      "createdAt": "2026-12-06T12:00:00.000Z",
      "updatedAt": "2026-12-06T12:00:00.000Z"
    },
    "replayed": false
  }
}
```

The example amounts and identifiers are illustrative. The implementation must return values resolved from the Ticketing service; it must not copy these examples.

Errors:

- `400 VALIDATION_ERROR`: malformed request or header.
- `401 UNAUTHENTICATED`: missing/invalid session.
- `403 EVENT_CHECKOUT_ACCESS_REQUIRED` or another Ticketing access error.
- `404 EVENT_NOT_FOUND` / `TICKET_TYPE_NOT_FOUND`.
- `409 IDEMPOTENCY_KEY_REUSED`.
- `409` or `422` when a selected item is no longer sellable or quantity rules fail.
- `422 COMMERCE_DOMAIN_NOT_AVAILABLE`: unsupported domain for this release.

### List the customer's orders

`GET /api/v1/orders?limit=20&cursor=<opaque-order-id>`

- Returns only orders belonging to the authenticated customer.
- `limit` defaults to 20 and is bounded to 1–50.
- `cursor` is the opaque `id` of the last item from the previous page.
- Sort order is newest first, with a stable ID tie-breaker.

Response:

```json
{
  "success": true,
  "data": {
    "orders": [],
    "page": {
      "limit": 20,
      "nextCursor": null,
      "hasMore": false
    }
  }
}
```

### Get an order

`GET /api/v1/orders/:orderId`

- Returns the full customer-safe order representation, items, reservation-group status and append-only status history.
- Returns `404 ORDER_NOT_FOUND` both when the order does not exist and when it belongs to another customer.
- Never returns saga command payloads, lease tokens, request hashes, private evidence references or internal error details.

## Stable response shapes

### Order status

The frontend must support these values even when some are not yet reachable in the first slice:

- `CREATED`
- `RESERVING`
- `RESERVED`
- `FULFILMENT_PENDING`
- `CONFIRMED`
- `COMPENSATING`
- `PARTIALLY_FULFILLED`
- `FAILED`
- `CANCELLED`
- `EXPIRED`

Do not map `RESERVED` to `CONFIRMED`. Reservation and fulfilment are different milestones.

### Item status

- `PENDING_RESERVATION`
- `RESERVED`
- `FULFILMENT_PENDING`
- `FULFILLED`
- `RELEASED`
- `FAILED`

### Pricing status

- `PENDING_RESERVATION`: no locked price or payable total exists yet.
- `LOCKED`: every source reservation returned an authoritative immutable price and the order total was computed by Commerce.

Amounts are decimal integer strings in the currency's minor unit. Never parse them into JavaScript `number`; use `BigInt` for arithmetic or a decimal-safe presentation helper.

### Error envelope

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "path": "body.items.0.quantity", "message": "..." }]
  }
}
```

Treat `code` as the machine contract. Messages are for display/logging and may change. Do not rely on error detail text for branching.

## Frontend behaviour requirements

1. Create one idempotency key when the customer starts a checkout attempt. Persist it with that attempt until the server returns an order or the customer explicitly starts a new attempt.
2. Disable duplicate submit while a request is in flight, but still send the idempotency key because browser retries, refreshes and network timeouts can occur.
3. If the request times out, retry the same payload with the same key. Do not generate a new key until the previous attempt has been resolved.
4. Display catalogue preview prices as estimates only. Do not show a final payable amount, payment button or success confirmation from an order-intent response.
5. Treat `CREATED` as an order intent awaiting reservation. The UI should say that the selection is being prepared, not that tickets are booked.
6. Render order state from the returned status, not optimistic local assumptions.
7. Handle empty order history, loading, pagination, stale cursor, unauthenticated state, unavailable domain, validation errors and retryable network failures explicitly.
8. Use `x-request-id` in support diagnostics, but never expose internal command payloads or raw database errors.

## Deliberate exclusions

- No cancellation endpoint in this slice; cancellation is a saga request and must not be faked by changing the order row.
- No public reservation, payment, ticket issuance or booking confirmation endpoint.
- No browser-calculated totals or client-supplied prices.
- No accommodation conversion.
- No Vybe checkout until its exact source-specific selection and immutable quote contracts are implemented.
- No payment provider or wallet integration.

## Versioning and change policy

- Additive optional response fields are permitted.
- Do not rename/remove fields or change status meaning in place.
- Breaking changes require a versioned API path or an explicit migration window with frontend coordination.
- Update this contract and its OpenAPI representation in the same PR as any API change.
